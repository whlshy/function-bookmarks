import * as vscode from 'vscode';
import { SECTION } from '../config';
import { findInnermost } from '../detection/engine';
import { addBookmark, updateBookmarksInFile } from '../storage/marks';
import { MarkStore } from '../storage/store';
import { SymbolService } from '../symbols/symbolService';
import { applyChanges, isWholeDocumentReplace, LineBookmark, LineChange, makeAnchor, OnLineDelete, shiftLine } from './model';
import { DeletionMemory, DeletionRecord } from './undoMemory';

export function onLineDeleteSetting(scope?: vscode.ConfigurationScope): OnLineDelete {
  return vscode.workspace.getConfiguration(SECTION, scope).get<OnLineDelete>('bookmarks.onLineDelete', 'moveToNext');
}

export interface LineChangeBatch {
  changes: LineChange[];
  lineCount: number;
  undo?: boolean;
}

const deletions = new DeletionMemory();

function blankBeforeInserts(e: vscode.TextDocumentChangeEvent): Set<vscode.TextDocumentContentChangeEvent> {
  const out = new Set<vscode.TextDocumentContentChangeEvent>();
  if (!e.contentChanges.some((c) => c.rangeLength === 0 && c.text.includes('\n'))) {
    return out;
  }
  const sorted = [...e.contentChanges].sort((a, b) => a.rangeOffset - b.rangeOffset);
  let shift = 0;
  for (const c of sorted) {
    if (c.rangeLength === 0 && c.text.includes('\n') && c.range.start.character > 0) {
      const pos = e.document.positionAt(c.rangeOffset + shift);
      if (pos.character > 0 && /^[ \t]*$/.test(e.document.lineAt(pos.line).text.slice(0, pos.character))) {
        out.add(c);
      }
    }
    shift += c.text.length - c.rangeLength;
  }
  return out;
}

export function toLineChanges(e: vscode.TextDocumentChangeEvent): LineChange[] {
  const blank = blankBeforeInserts(e);
  return e.contentChanges.map((c) => ({
    startLine: c.range.start.line,
    startChar: c.range.start.character,
    endLine: c.range.end.line,
    endChar: c.range.end.character,
    text: c.text.replace(/\r\n/g, '\n'),
    ...(blank.has(c) ? { blankBefore: true } : {}),
  }));
}

function deletedBy(line: number, changes: LineChange[]): boolean {
  const ordered = [...changes].sort((a, b) => b.startLine - a.startLine || b.startChar - a.startChar);
  let deleted = false;
  for (const c of ordered) {
    const r = shiftLine(line, c);
    line = r.line;
    deleted = deleted || r.deleted;
  }
  return deleted;
}

export async function applyLineChangeBatches(
  store: MarkStore,
  doc: vscode.TextDocument,
  batches: LineChangeBatch[],
): Promise<void> {
  if (!batches.length) {
    return;
  }
  const loc = store.locate(doc.uri);
  if (!loc) {
    return;
  }
  const hasMarks = store.bookmarksFor(doc.uri).length > 0;
  const single = batches.length === 1 && batches[0].changes.length === 1 ? batches[0] : undefined;
  if (!hasMarks && !single?.undo) {
    return;
  }
  const key = doc.uri.toString();
  const undoOf = single?.undo ? deletions.takeUndo(key, single.changes[0]) : undefined;
  if (!hasMarks && !undoOf?.removed.length) {
    return;
  }
  const mode = onLineDeleteSetting(doc.uri);
  const restore = new Map(undoOf?.moved.map((m) => [m.id, m]));
  const record: DeletionRecord | undefined =
    single && !single.undo ? { change: single.changes[0], moved: [], removed: [] } : undefined;
  await store.update(
    loc.folder,
    (d) => {
      let next = updateBookmarksInFile(d, loc.rel, (b) => {
        if (!store.isVisible(loc.folder, b)) {
          return b;
        }
        const back = restore.get(b.id);
        if (back && b.line === back.afterLine) {
          const restored: LineBookmark = { ...b, line: back.line };
          if (back.status) {
            restored.status = back.status;
          } else {
            delete restored.status;
          }
          return restored;
        }
        const deleted = record ? deletedBy(b.line, [record.change]) : false;
        const away = b.status === 'notOnBranch';
        let cur = b;
        for (const batch of batches) {
          const last = Math.max(0, batch.lineCount - 1);
          const r = applyChanges(cur, batch.changes, away ? 'moveToNext' : mode);
          if (!r) {
            if (deleted) {
              record?.removed.push(b);
            }
            return undefined;
          }
          const moved = { ...cur, line: Math.min(r.line, last) };
          if (r.status) {
            moved.status = r.status;
          } else {
            delete moved.status;
          }
          cur = moved;
        }
        if (deleted) {
          record?.moved.push({ id: b.id, line: b.line, status: b.status, afterLine: cur.line });
        }
        return cur;
      });
      for (const b of undoOf?.removed ?? []) {
        if (!(next.bookmarks ?? []).some((x) => x.id === b.id)) {
          next = addBookmark(next, b);
        }
      }
      return next;
    },
    { deferSave: true },
  );
  if (record) {
    deletions.remember(key, record);
  }
}

export class BookmarkTracker implements vscode.Disposable {
  private disposables: vscode.Disposable[] = [];
  handledByDiff?: (e: vscode.TextDocumentChangeEvent, changes: LineChange[]) => boolean;
  beforeRefreshAnchors?: (doc: vscode.TextDocument) => Promise<void>;

  constructor(
    private readonly store: MarkStore,
    private readonly service: SymbolService,
  ) {
    this.disposables.push(
      vscode.workspace.onDidChangeTextDocument((e) => void this.onChange(e)),
      vscode.workspace.onDidSaveTextDocument((doc) => void this.refreshAnchors(doc)),
    );
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  private async onChange(e: vscode.TextDocumentChangeEvent): Promise<void> {
    if (!e.contentChanges.length) {
      return;
    }
    const loc = this.store.locate(e.document.uri);
    const undo = e.reason === vscode.TextDocumentChangeReason.Undo;
    if (!loc || (this.store.bookmarksFor(e.document.uri).length === 0 && !undo)) {
      return;
    }
    const changes = toLineChanges(e);
    if (isWholeDocumentReplace(changes, e.document.lineCount) || this.handledByDiff?.(e, changes)) {
      return;
    }
    await applyLineChangeBatches(this.store, e.document, [
      { changes, lineCount: e.document.lineCount, undo },
    ]);
  }

  async refreshAnchors(doc: vscode.TextDocument): Promise<void> {
    await this.beforeRefreshAnchors?.(doc);
    const loc = this.store.locate(doc.uri);
    if (!loc || this.store.bookmarksFor(doc.uri).length === 0) {
      return;
    }
    const lines = doc.getText().split(/\r?\n/);
    const symbols = (await this.service.getSymbols(doc)).symbols;
    await this.store.update(
      loc.folder,
      (d) =>
        updateBookmarksInFile(d, loc.rel, (b) => {
          if (b.status === 'lost' || b.status === 'notOnBranch' || !this.store.isVisible(loc.folder, b)) {
            return b;
          }
          const sym = findInnermost(symbols, b.line);
          return { ...b, anchor: makeAnchor(lines, b.line, sym?.path, sym?.startLine) };
        }),
      { deferSave: true },
    );
  }
}
