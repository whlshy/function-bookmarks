import * as fs from 'fs/promises';
import * as vscode from 'vscode';
import { readUnlessAway } from '../core/folderAway';
import { uriKey } from './uris';

const RETRY_DELAYS_MS = [2000, 5000, 10000];

let shared: FolderPresence | undefined;

export function isFolderReachable(folder: vscode.WorkspaceFolder): Promise<boolean> {
  return shared ? shared.check(folder) : Promise.resolve(true);
}

export class FolderPresence implements vscode.Disposable {
  private readonly away = new Map<string, vscode.WorkspaceFolder>();
  private readonly checks = new Map<string, Promise<boolean>>();
  private readonly sightings = new Map<string, number>();
  private readonly left = new vscode.EventEmitter<vscode.WorkspaceFolder>();
  private readonly returned = new vscode.EventEmitter<vscode.WorkspaceFolder>();
  readonly onDidLeave = this.left.event;
  readonly onDidReturn = this.returned.event;
  private readonly disposables: vscode.Disposable[];
  private timer: NodeJS.Timeout | undefined;
  private attempts = 0;
  private checkingAway: Promise<void> | undefined;
  private disposed = false;
  retryDelaysMs: readonly number[] = RETRY_DELAYS_MS;

  constructor() {
    shared ??= this;
    this.disposables = [
      this.left,
      this.returned,
      vscode.window.onDidChangeWindowState((s) => {
        if (s.focused) {
          this.attempts = 0;
          void this.checkAway();
        }
      }),
      vscode.workspace.onDidChangeWorkspaceFolders((e) => e.removed.forEach((folder) => this.away.delete(uriKey(folder.uri)))),
    ];
  }

  dispose(): void {
    this.disposed = true;
    shared = shared === this ? undefined : shared;
    clearTimeout(this.timer);
    this.disposables.forEach((d) => d.dispose());
  }

  isAway(folder: vscode.WorkspaceFolder): boolean {
    return this.away.has(uriKey(folder.uri));
  }

  check(folder: vscode.WorkspaceFolder): Promise<boolean> {
    const key = uriKey(folder.uri);
    const running = this.checks.get(key);
    if (running) {
      return running;
    }
    const check = this.look(folder).finally(() => this.checks.get(key) === check && this.checks.delete(key));
    this.checks.set(key, check);
    return check;
  }

  private async look(folder: vscode.WorkspaceFolder): Promise<boolean> {
    const key = uriKey(folder.uri);
    const seenBefore = this.sightings.get(key);
    try {
      await (folder.uri.scheme === 'file' ? fs.stat(folder.uri.fsPath) : vscode.workspace.fs.stat(folder.uri));
    } catch {
      const wasSeenSince = this.sightings.get(key) !== seenBefore;
      if (!wasSeenSince) {
        this.leave(folder);
      }
      return wasSeenSince;
    }
    this.arrive(folder);
    return true;
  }

  async read<T>(folder: vscode.WorkspaceFolder, read: () => Promise<T>): Promise<T> {
    const result = await readUnlessAway(read, () => this.check(folder), 'The project folder is unavailable');
    this.arrive(folder);
    return result;
  }

  private leave(folder: vscode.WorkspaceFolder): void {
    const key = uriKey(folder.uri);
    const isOpen = vscode.workspace.workspaceFolders?.some((f) => uriKey(f.uri) === key);
    if (this.disposed || !isOpen || this.away.has(key)) {
      return;
    }
    this.away.set(key, folder);
    this.attempts = 0;
    this.checkLater();
    this.left.fire(folder);
  }

  private arrive(folder: vscode.WorkspaceFolder): void {
    const key = uriKey(folder.uri);
    this.sightings.set(key, (this.sightings.get(key) ?? 0) + 1);
    this.checks.delete(key);
    if (this.away.delete(key) && !this.disposed) {
      this.returned.fire(folder);
    }
  }

  private checkLater(): void {
    clearTimeout(this.timer);
    if (this.disposed || !this.away.size) {
      return;
    }
    const delay = this.retryDelaysMs[Math.min(this.attempts++, this.retryDelaysMs.length - 1)];
    this.timer = setTimeout(() => void this.checkAway(), delay);
  }

  private checkAway(): Promise<void> {
    this.checkingAway ??= Promise.all([...this.away.values()].map((folder) => this.check(folder)))
      .then(() => undefined)
      .finally(() => {
        this.checkingAway = undefined;
        this.checkLater();
      });
    return this.checkingAway;
  }
}
