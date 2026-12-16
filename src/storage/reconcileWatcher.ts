import * as vscode from 'vscode';
import { SymbolService } from '../symbols/symbolService';
import { reconcileFile } from './reconcile';
import { MarkStore } from './store';

export class ReconcileWatcher implements vscode.Disposable {
  private timers = new Map<string, NodeJS.Timeout>();
  private disposables: vscode.Disposable[] = [];

  constructor(
    private readonly store: MarkStore,
    private readonly service: SymbolService,
  ) {
    this.disposables.push(
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.contentChanges.length) {
          this.schedule(e.document);
        }
      }),
      vscode.workspace.onDidSaveTextDocument((doc) => void this.reconcile(doc)),
    );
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
    return this.store.update(loc.folder, (d) => reconcileFile(d, loc.rel, symbols), { deferSave: true });
  }
}
