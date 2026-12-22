import * as vscode from 'vscode';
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

  constructor() {
    this.disposables.push(
      this.changed,
      vscode.workspace.onDidChangeWorkspaceFolders((e) => {
        for (const folder of e.removed) {
          this.forgetFolder(folder);
        }
        void this.refresh();
      }),
      vscode.window.onDidChangeWindowState((s) => s.focused && void this.refresh()),
    );
  }

  dispose(): void {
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
        for (const folder of folders) {
          await this.refreshFolder(folder);
        }
      } while (this.again);
    })().finally(() => {
      this.refreshing = undefined;
    });
    return this.refreshing;
  }

  private forgetFolder(folder: vscode.WorkspaceFolder): void {
    const key = uriKey(folder.uri);
    this.watchers.get(key)?.dispose();
    this.watchers.delete(key);
    this.gitDirs.delete(key);
    this.states.delete(key);
    this.statesKnown.delete(key);
  }

  private pruneRemovedFolders(activeKeys: Set<string>): void {
    for (const [key, watcher] of [...this.watchers.entries()]) {
      if (!activeKeys.has(key)) {
        watcher.dispose();
        this.watchers.delete(key);
      }
    }
    for (const key of [...this.gitDirs.keys()]) {
      if (!activeKeys.has(key)) {
        this.gitDirs.delete(key);
      }
    }
    for (const key of [...this.states.keys()]) {
      if (!activeKeys.has(key)) {
        this.states.delete(key);
      }
    }
    for (const key of [...this.statesKnown]) {
      if (!activeKeys.has(key)) {
        this.statesKnown.delete(key);
      }
    }
  }

  async read(folder: vscode.WorkspaceFolder): Promise<BranchState | undefined> {
    return this.refreshFolder(folder);
  }

  private async refreshFolder(folder: vscode.WorkspaceFolder): Promise<BranchState | undefined> {
    if (folder.uri.scheme !== 'file') {
      return undefined;
    }
    const key = uriKey(folder.uri);
    let dir = this.gitDirs.get(key);
    if (!dir) {
      dir = await findGitDir(folder.uri.fsPath);
      if (dir) {
        this.gitDirs.set(key, dir);
        this.watchHead(key, dir);
      }
    }
    const next = dir ? await readBranch(dir) : undefined;
    const prev = this.states.get(key);
    this.states.set(key, next);
    if (prev?.id !== next?.id && this.statesKnown.has(key)) {
      this.changed.fire({ folder, from: prev, to: next });
    }
    this.statesKnown.add(key);
    return next;
  }

  async rescan(): Promise<void> {
    this.watchers.forEach((w) => w.dispose());
    this.watchers.clear();
    this.gitDirs.clear();
    const before = new Map(this.states);
    this.states.clear();
    this.statesKnown.clear();
    await this.refresh();
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const key = uriKey(folder.uri);
      const from = before.get(key);
      const to = this.states.get(key);
      if (from?.id !== to?.id) {
        this.changed.fire({ folder, from, to });
      }
    }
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
    return dir ? listBranches(dir) : undefined;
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
