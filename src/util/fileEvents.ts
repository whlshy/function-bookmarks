import * as vscode from 'vscode';
import { isAtomicTempPath } from '../core/atomicWrite';
import { BOOKMARKS_FILE } from '../core/storeFile';

export function isInsideGitDir(uri: vscode.Uri): boolean {
  return /\/\.git(\/|$)/.test(uri.path);
}

export function isBookmarksTempUri(uri: vscode.Uri): boolean {
  return isAtomicTempPath(uri.path, BOOKMARKS_FILE);
}

export class FileEvents implements vscode.Disposable {
  private readonly created = new vscode.EventEmitter<vscode.Uri>();
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  private readonly deleted = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidCreate = this.created.event;
  readonly onDidChange = this.changed.event;
  readonly onDidDelete = this.deleted.event;
  private readonly disposables: vscode.Disposable[];

  constructor() {
    const watcher = vscode.workspace.createFileSystemWatcher('**/*');
    const forward = (emitter: vscode.EventEmitter<vscode.Uri>) => (uri: vscode.Uri) => {
      if (!isInsideGitDir(uri) && !isBookmarksTempUri(uri)) {
        emitter.fire(uri);
      }
    };
    this.disposables = [
      watcher,
      watcher.onDidCreate(forward(this.created)),
      watcher.onDidChange(forward(this.changed)),
      watcher.onDidDelete(forward(this.deleted)),
      this.created,
      this.changed,
      this.deleted,
    ];
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
