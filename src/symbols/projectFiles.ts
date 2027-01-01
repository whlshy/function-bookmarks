import * as vscode from 'vscode';
import { isAtomicTempPath } from '../core/atomicWrite';
import { BOOKMARKS_FILE } from '../core/storeFile';
import { uriKey } from '../util/uris';
import { matchesAny, relativeUnder } from '../util/paths';
import { projectGlobs, SECTION } from '../config';
import { FileEvents } from '../util/fileEvents';
import { FolderPresence } from '../util/folderPresence';
import { buildDirTree, DirTree } from './projectTree';

const MAX_FILES = 20000;

function anyOf(patterns: string[]): string | undefined {
  return patterns.length > 1 ? `{${patterns.join(',')}}` : patterns[0];
}

export interface FolderFiles {
  folder: vscode.WorkspaceFolder;
  rels: string[];
  tree: DirTree;
  truncated: boolean;
}

export class ProjectFiles implements vscode.Disposable {
  private cache = new Map<string, Promise<FolderFiles>>();
  private resolved = new Map<string, Set<string>>();
  private globs = new Map<string, { include: string; exclude: string[] }>();
  private dirty = new Set<string>();
  private probed: 'empty' | 'some' | undefined;
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private disposables: vscode.Disposable[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(
    files: FileEvents,
    private readonly presence: FolderPresence,
  ) {
    const all = () => {
      for (const key of this.cache.keys()) {
        this.dirty.add(key);
      }
      this.flushSoon();
    };
    this.disposables.push(
      presence.onDidReturn((folder) => {
        this.dirty.add(uriKey(folder.uri));
        this.flushSoon();
      }),
      files.onDidCreate((uri) => void this.touched(uri, false)),
      files.onDidDelete((uri) => void this.touched(uri, true)),
      vscode.workspace.onDidCreateFiles((e) => e.files.forEach((uri) => void this.touched(uri, false))),
      vscode.workspace.onDidDeleteFiles((e) => e.files.forEach((uri) => void this.touched(uri, true))),
      vscode.workspace.onDidRenameFiles((e) =>
        e.files.forEach(({ oldUri, newUri }) => {
          void this.touched(oldUri, true);
          void this.touched(newUri, false);
        }),
      ),
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        this.cache.clear();
        this.resolved.clear();
        this.globs.clear();
        this.flushSoon();
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration(`${SECTION}.project`)) {
          this.globs.clear();
          all();
        }
      }),
    );
  }

  dispose(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    [...this.disposables, this.changed].forEach((d) => d.dispose());
  }

  private globsOf(folder: vscode.WorkspaceFolder): { include: string; exclude: string[] } {
    const key = uriKey(folder.uri);
    let g = this.globs.get(key);
    if (!g) {
      g = projectGlobs(folder.uri);
      this.globs.set(key, g);
    }
    return g;
  }

  private async touched(uri: vscode.Uri, removed: boolean): Promise<void> {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (!folder) {
      return;
    }
    const key = uriKey(folder.uri);
    const rel = relativeUnder(folder.uri.path, uri.path);
    const mayChangeProbe = this.probed === (removed ? 'some' : 'empty');
    if (!rel || this.presence.isAway(folder) || isAtomicTempPath(rel, BOOKMARKS_FILE) || (!this.cache.has(key) && !mayChangeProbe) || this.dirty.has(key)) {
      return;
    }
    const { include, exclude } = this.globsOf(folder);
    if (matchesAny(exclude, rel)) {
      return;
    }
    let affects = matchesAny([include], rel);
    if (!affects && removed) {
      const rels = this.resolved.get(key);
      affects = !rels || [...rels].some((r) => r.startsWith(`${rel}/`));
    } else if (!affects) {
      affects = await vscode.workspace.fs.stat(uri).then(
        (s) => (s.type & vscode.FileType.Directory) !== 0,
        () => false,
      );
    }
    if (affects && (!removed || (await this.presence.check(folder)))) {
      this.dirty.add(key);
      this.flushSoon();
    }
  }

  private flushSoon(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      const onlyProbed = this.dirty.size > 0 && ![...this.dirty].some((key) => this.cache.has(key));
      for (const key of this.dirty) {
        this.cache.delete(key);
        this.resolved.delete(key);
      }
      this.dirty.clear();
      if (onlyProbed) {
        void this.probeAgain();
      } else {
        this.changed.fire();
      }
    }, 500);
  }

  private async probeAgain(): Promise<void> {
    const before = this.probed;
    await this.hasAny().catch(() => undefined);
    if (this.probed !== before) {
      this.changed.fire();
    }
  }

  list(folder: vscode.WorkspaceFolder): Promise<FolderFiles> {
    const key = uriKey(folder.uri);
    let p = this.cache.get(key);
    if (!p) {
      p = this.scan(folder);
      this.cache.set(key, p);
      const scanning = p;
      void p.then(
        (r) => {
          if (this.cache.get(key) === scanning) {
            this.resolved.set(key, new Set(r.rels));
          }
        },
        () => {
          if (this.cache.get(key) === scanning) {
            this.cache.delete(key);
          }
        },
      );
    }
    return p;
  }

  async all(): Promise<FolderFiles[]> {
    return Promise.all((vscode.workspace.workspaceFolders ?? []).map((f) => this.list(f)));
  }

  async hasAny(): Promise<boolean> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    for (const folder of folders) {
      const key = uriKey(folder.uri);
      const cached = this.dirty.has(key) ? undefined : this.resolved.get(key);
      if (cached) {
        if (cached.size > 0) {
          return true;
        }
        continue;
      }
      const { include, exclude } = this.globsOf(folder);
      const excludeGlob = anyOf([...exclude, `**/${BOOKMARKS_FILE}.*.tmp`]);
      const hit = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, include), excludeGlob, 1);
      if (hit.length > 0) {
        this.probed = 'some';
        return true;
      }
      await this.presence.check(folder);
    }
    this.probed = 'empty';
    return false;
  }

  private async scan(folder: vscode.WorkspaceFolder): Promise<FolderFiles> {
    const { include, exclude } = this.globsOf(folder);
    const uris = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, include), anyOf(exclude), MAX_FILES + 1);
    if (!uris.length) {
      await this.presence.check(folder);
    }
    const rels = uris
      .map((u) => relativeUnder(folder.uri.path, u.path))
      .filter((r): r is string => !!r && !isAtomicTempPath(r, BOOKMARKS_FILE));
    return { folder, rels: rels.slice(0, MAX_FILES), tree: buildDirTree(rels.slice(0, MAX_FILES)), truncated: rels.length > MAX_FILES };
  }
}
