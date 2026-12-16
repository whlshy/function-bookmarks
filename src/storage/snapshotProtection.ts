import * as vscode from 'vscode';

export class SnapshotProtection implements vscode.Disposable {
  private files = new Set<string>();
  private startupCheckPending = false;
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(private readonly hasData: (folder: vscode.WorkspaceFolder) => boolean) {}

  dispose(): void {
    this.changed.dispose();
  }

  isProtected(fileUriKey: string): boolean {
    if (this.files.has(fileUriKey)) {
      return true;
    }
    if (!this.startupCheckPending) {
      return false;
    }
    const folder = folderOfFileKey(fileUriKey);
    return !folder || !this.hasData(folder);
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
