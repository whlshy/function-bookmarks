import * as vscode from 'vscode';
import { uriKey } from '../util/uris';

export class SnapshotProtection implements vscode.Disposable {
  private files = new Set<string>();
  private startupCheckPending = false;
  private readonly returning = new Map<string, number>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(
    private readonly hasData: (folder: vscode.WorkspaceFolder) => boolean,
    private readonly isAway: (folder: vscode.WorkspaceFolder) => boolean,
  ) {}

  dispose(): void {
    this.changed.dispose();
  }

  isProtected(fileUriKey: string): boolean {
    if (this.files.has(fileUriKey)) {
      return true;
    }
    const folder = folderOfFileKey(fileUriKey);
    if (folder && this.isAway(folder)) {
      return true;
    }
    const isPending = this.startupCheckPending || (!!folder && this.returning.has(uriKey(folder.uri)));
    return isPending && (!folder || !this.hasData(folder));
  }

  async whileReturning(folder: vscode.WorkspaceFolder, run: () => Promise<void>): Promise<void> {
    const key = uriKey(folder.uri);
    this.returning.set(key, (this.returning.get(key) ?? 0) + 1);
    try {
      await run();
    } finally {
      const left = this.returning.get(key)! - 1;
      if (left) {
        this.returning.set(key, left);
      } else {
        this.returning.delete(key);
        this.changed.fire();
      }
    }
  }

  beginStartupCheck(pending: boolean): void {
    this.startupCheckPending = pending;
  }

  get startupPending(): boolean {
    return this.startupCheckPending;
  }

  finishStartupCheck(wasPending: boolean): void {
    if (wasPending || this.startupCheckPending) {
      this.startupCheckPending = false;
      this.changed.fire();
    }
  }

  set(next: Set<string>): void {
    const shrank = [...this.files].some((k) => !next.has(k));
    this.files = next;
    if (shrank) {
      this.changed.fire();
    }
  }

  add(keys: Set<string>): void {
    for (const k of keys) {
      this.files.add(k);
    }
  }

  release(keys: Set<string>): void {
    let removed = false;
    for (const k of keys) {
      if (this.files.delete(k)) {
        removed = true;
      }
    }
    if (removed) {
      this.changed.fire();
    }
  }
}

function folderOfFileKey(fileUriKey: string): vscode.WorkspaceFolder | undefined {
  try {
    return vscode.workspace.getWorkspaceFolder(vscode.Uri.parse(fileUriKey));
  } catch {
    return undefined;
  }
}
