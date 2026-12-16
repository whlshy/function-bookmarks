import * as vscode from 'vscode';
import { isAtomicTempPath } from '../core/atomicWrite';
import { BOOKMARKS_FILE } from '../core/storeFile';
import { uriKey } from '../util/uris';
import { matchesAny, relativeUnder } from '../util/paths';
import { projectGlobs, SECTION } from '../config';
import { FileEvents } from '../util/fileEvents';
import { buildDirTree, DirTree } from './projectTree';

const MAX_FILES = 20000;

export interface FolderFiles {
  folder: vscode.WorkspaceFolder;
  rels: string[];
  tree: DirTree;
  truncated: boolean;
}

export class ProjectFiles implements vscode.Disposable {
  private cache = new Map<string, Promise<FolderFiles>>();
  private resolved = new Map<string, Set<string>>();
  private dirty = new Set<string>();
  private emptyProbed = false;
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private disposables: vscode.Disposable[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(files: FileEvents) {
    const all = () => {
      for (const key of this.cache.keys()) {
        this.dirty.add(key);
      }
      this.flushSoon();
    };
    this.disposables.push(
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
        this.flushSoon();
      }),
      vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration(`${SECTION}.project`) && all()),
    );
  }

  dispose(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    [...this.disposables, this.changed].forEach((d) => d.dispose());
  }

  private async touched(uri: vscode.Uri, removed: boolean): Promise<void> {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (!folder) {
      return;
    }
    const key = uriKey(folder.uri);
    const rel = relativeUnder(folder.uri.path, uri.path);
    if (!rel || isAtomicTempPath(rel, BOOKMARKS_FILE) || (!this.cache.has(key) && !(this.emptyProbed && !removed)) || this.dirty.has(key)) {
      return;
    }
    const { include, exclude } = projectGlobs(folder.uri);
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
    if (affects) {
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
      for (const key of this.dirty) {
        this.cache.delete(key);
        this.resolved.delete(key);
      }
      this.dirty.clear();
      this.changed.fire();
    }, 500);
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
        () => undefined,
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
      const { include, exclude } = projectGlobs(folder.uri);
      const excludePatterns = [...exclude, `**/${BOOKMARKS_FILE}.*.tmp`];
      const excludeGlob = excludePatterns.length > 1 ? `{${excludePatterns.join(',')}}` : excludePatterns[0];
      const hit = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, include), excludeGlob, 1);
      if (hit.length > 0) {
        this.emptyProbed = false;
        return true;
      }
    }
    this.emptyProbed = true;
    return false;
  }

  private async scan(folder: vscode.WorkspaceFolder): Promise<FolderFiles> {
    const { include, exclude } = projectGlobs(folder.uri);
    const excludeGlob = exclude.length ? `{${exclude.join(',')}}` : undefined;
    const uris = await vscode.workspace.findFiles(new vscode.RelativePattern(folder, include), excludeGlob, MAX_FILES + 1);
    const rels = uris
      .map((u) => relativeUnder(folder.uri.path, u.path))
      .filter((r): r is string => !!r && !isAtomicTempPath(r, BOOKMARKS_FILE));
    return { folder, rels: rels.slice(0, MAX_FILES), tree: buildDirTree(rels.slice(0, MAX_FILES)), truncated: rels.length > MAX_FILES };
  }
}
