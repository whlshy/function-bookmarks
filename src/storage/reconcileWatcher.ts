import * as vscode from 'vscode';
import { SymbolService } from '../symbols/symbolService';
import { uriKey } from '../util/uris';
import { reconcileFile } from './reconcile';
import { MarkStore } from './store';
import { SymbolHistory } from './symbolHistory';

export class ReconcileWatcher implements vscode.Disposable {
  private timers = new Map<string, NodeJS.Timeout>();
  private readonly recording = new Set<string>();
  private disposables: vscode.Disposable[] = [];

  constructor(
    private readonly store: MarkStore,
    private readonly service: SymbolService,
    private readonly history?: SymbolHistory,
  ) {
    this.disposables.push(
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.contentChanges.length) {
          this.schedule(e.document);
        }
      }),
      vscode.workspace.onDidSaveTextDocument((doc) => void this.reconcile(doc)),
      vscode.workspace.onDidOpenTextDocument((doc) => void this.recordFirst(doc)),
      store.onDidChange((e) => {
        if (!e || e.symbolsChanged) {
          vscode.workspace.textDocuments.forEach((doc) => void this.recordFirst(doc));
        }
      }),
    );
    vscode.workspace.textDocuments.forEach((doc) => void this.recordFirst(doc));
  }

  private async recordFirst(doc: vscode.TextDocument): Promise<void> {
    const key = uriKey(doc.uri);
    if (!this.history || this.recording.has(key) || this.history.get(key) || !this.store.hasSymbolMarks(doc.uri)) {
      return;
    }
    this.recording.add(key);
    try {
      const { symbols } = await this.service.getSymbols(doc);
      if (!this.history.get(key) && this.store.hasSymbolMarks(doc.uri)) {
        this.history.record(key, symbols);
      }
    } finally {
      this.recording.delete(key);
    }
  }

  dispose(): void {
    this.timers.forEach((t) => clearTimeout(t));
    this.disposables.forEach((d) => d.dispose());
  }

  private schedule(doc: vscode.TextDocument): void {
    if (!this.store.hasSymbolMarks(doc.uri)) {
      return;
    }
    const key = doc.uri.toString();
    const t = this.timers.get(key);
    if (t) {
      clearTimeout(t);
    }
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        void this.reconcile(doc);
      }, 500),
    );
  }

  async reconcile(doc: vscode.TextDocument): Promise<boolean> {
    const loc = this.store.locate(doc.uri);
    if (!loc || !this.store.hasSymbolMarks(doc.uri)) {
      return false;
    }
    const symbols = (await this.service.getSymbols(doc)).symbols;
    const key = uriKey(doc.uri);
    const updated = await this.store.update(
      loc.folder,
      (d) => reconcileFile(d, loc.rel, symbols, this.history?.get(key)),
      { deferSave: true },
    );
    if (!this.store.isBroken(loc.folder) && this.store.hasSymbolMarks(doc.uri)) {
      this.history?.record(key, symbols);
    }
    return updated;
  }
}
