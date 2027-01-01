import * as vscode from 'vscode';
import { FolderPresence } from '../util/folderPresence';
import { uriKey } from '../util/uris';
import { BranchState, findGitDir, listBranches, readBranch } from './branch';

export interface BranchChange {
  folder: vscode.WorkspaceFolder;
  from: BranchState | undefined;
  to: BranchState | undefined;
}

export class BranchService implements vscode.Disposable {
  private states = new Map<string, BranchState | undefined>();
  private gitDirs = new Map<string, string | undefined>();
  private watchers = new Map<string, vscode.Disposable>();
  private readonly changed = new vscode.EventEmitter<BranchChange>();
  readonly onDidChange = this.changed.event;
  private disposables: vscode.Disposable[] = [];
  private refreshing: Promise<void> | undefined;
  private again = false;
  private readonly reading = new Map<string, Promise<BranchState | undefined>>();
  private readonly gitless = new Set<string>();
  private readonly generations = new Map<string, number>();
  private disposed = false;

  constructor(private readonly presence: FolderPresence) {
    this.disposables.push(
      this.changed,
      vscode.workspace.onDidChangeWorkspaceFolders((e) => {
        for (const folder of e.removed) {
          this.forgetFolder(folder);
        }
        void this.refresh();
      }),
      vscode.window.onDidChangeWindowState((s) => s.focused && void this.refresh()),
      presence.onDidReturn((folder) => {
        this.forgetGitDir(uriKey(folder.uri));
        void this.refresh();
      }),
    );
  }

  dispose(): void {
    this.disposed = true;
    this.watchers.forEach((w) => w.dispose());
    this.disposables.forEach((d) => d.dispose());
  }

  current(folder: vscode.WorkspaceFolder | undefined): BranchState | undefined {
    return folder ? this.states.get(uriKey(folder.uri)) : undefined;
  }

  name(folder: vscode.WorkspaceFolder | undefined): string | undefined {
    return this.current(folder)?.name;
  }

  refresh(): Promise<void> {
    if (this.refreshing) {
      this.again = true;
      return this.refreshing;
    }
    this.refreshing = (async () => {
      do {
        this.again = false;
        const folders = vscode.workspace.workspaceFolders ?? [];
        this.pruneRemovedFolders(new Set(folders.map((f) => uriKey(f.uri))));
        await Promise.all(folders.map((folder) => this.refreshFolder(folder)));
      } while (this.again);
    })().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  private forgetFolder(folder: vscode.WorkspaceFolder): void {
    this.forgetKey(uriKey(folder.uri));
  }

  private forgetKey(key: string): void {
    this.forgetGitDir(key);
    this.states.delete(key);
    this.statesKnown.delete(key);
  }

  private forgetGitDir(key: string): void {
    this.watchers.get(key)?.dispose();
    this.watchers.delete(key);
    this.gitDirs.delete(key);
    this.gitless.delete(key);
    this.generations.set(key, (this.generations.get(key) ?? 0) + 1);
  }

  private pruneRemovedFolders(activeKeys: Set<string>): void {
    for (const key of new Set([...this.watchers.keys(), ...this.gitDirs.keys(), ...this.gitless, ...this.states.keys(), ...this.statesKnown])) {
      if (!activeKeys.has(key)) {
        this.forgetKey(key);
      }
    }
  }

  async read(folder: vscode.WorkspaceFolder): Promise<BranchState | undefined> {
    return this.refreshFolder(folder);
  }

  private async readHead(folder: vscode.WorkspaceFolder): Promise<BranchState | undefined> {
    const key = uriKey(folder.uri);
    let dir = this.gitDirs.get(key);
    if (!dir) {
      const generation = this.generations.get(key);
      dir = await findGitDir(folder.uri.fsPath);
      if (dir && !this.disposed && this.generations.get(key) === generation) {
        this.gitDirs.set(key, dir);
        this.watchHead(key, dir);
      }
    }
    return dir ? readBranch(dir) : undefined;
  }

  private refreshFolder(folder: vscode.WorkspaceFolder): Promise<BranchState | undefined> {
    if (folder.uri.scheme !== 'file') {
      return Promise.resolve(undefined);
    }
    const key = uriKey(folder.uri);
    const update = () => this.updateState(folder);
    const reading = (this.reading.get(key) ?? Promise.resolve()).then(update, update);
    this.reading.set(key, reading);
    return reading.finally(() => {
      if (this.reading.get(key) === reading) {
        this.reading.delete(key);
      }
    });
  }

  private async updateState(folder: vscode.WorkspaceFolder): Promise<BranchState | undefined> {
    const key = uriKey(folder.uri);
    const keepState = () => {
      this.statesKnown.add(key);
      return this.states.get(key);
    };
    if (this.presence.isAway(folder)) {
      return keepState();
    }
    let next = await this.readHead(folder);
    for (let isConfirmed = this.gitless.has(key); !next; isConfirmed = true) {
      if (!(await this.presence.check(folder))) {
        return keepState();
      }
      if (isConfirmed) {
        this.gitless.add(key);
        break;
      }
      next = await this.readHead(folder);
    }
    if (next) {
      this.gitless.delete(key);
    }
    const prev = this.states.get(key);
    this.states.set(key, next);
    if (prev?.id !== next?.id && this.statesKnown.has(key)) {
      this.changed.fire({ folder, from: prev, to: next });
    }
    this.statesKnown.add(key);
    return next;
  }

  async rescan(): Promise<void> {
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const key = uriKey(folder.uri);
      this.forgetGitDir(key);
      this.statesKnown.add(key);
    }
    await this.refresh();
  }

  isAway(folder: vscode.WorkspaceFolder): boolean {
    return this.presence.isAway(folder);
  }

  async gitDirOf(folder: vscode.WorkspaceFolder): Promise<string | undefined> {
    if (!this.gitDirs.get(uriKey(folder.uri))) {
      await this.refreshFolder(folder);
    }
    return this.gitDirs.get(uriKey(folder.uri));
  }

  async existingBranches(folder: vscode.WorkspaceFolder): Promise<string[] | undefined> {
    if (!this.gitDirs.get(uriKey(folder.uri))) {
      await this.refreshFolder(folder);
    }
    const dir = this.gitDirs.get(uriKey(folder.uri));
    if (!dir || !(await this.presence.check(folder))) {
      return undefined;
    }
    try {
      const names = await listBranches(dir);
      return (await this.presence.check(folder)) ? names : undefined;
    } catch {
      return undefined;
    }
  }

  private statesKnown = new Set<string>();

  private watchHead(key: string, gitDir: string): void {
    this.watchers.get(key)?.dispose();
    const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(gitDir), 'HEAD'));
    const on = () => void this.refresh();
    w.onDidChange(on);
    w.onDidCreate(on);
    this.watchers.set(key, w);
  }
}
