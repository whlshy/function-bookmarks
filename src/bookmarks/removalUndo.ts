import * as vscode from 'vscode';
import { checkLineBookmarks } from '../core/resolve';
import { findByPath } from '../detection/engine';
import { loadSource } from '../symbols/documentSource';
import { splitLines } from './relocate';
import { SymbolMark } from '../storage/marks';
import { MarkStore } from '../storage/store';
import { SymbolService } from '../symbols/symbolService';
import { uriKey } from '../util/uris';
import { LineBookmark } from './model';
import {
  batchTotalCount,
  RemovalBatch,
  RemovalUndoHistory,
  restoreBookmarksInStore,
  singleRemovedTitle,
  symbolLineKey,
} from './removalUndoModel';

export interface FolderRemoval {
  folder: vscode.WorkspaceFolder;
  bookmarks: LineBookmark[];
  symbols: SymbolMark[];
}

export interface UndoRestoreResult {
  restored: number;
  skipped: number;
  numbersDropped: number;
  folderMissing: number;
  alreadyRestored?: boolean;
}

export class BookmarkRemovalUndo {
  private readonly history = new RemovalUndoHistory();
  lastNotice: string | undefined;
  lastRestoreStatus: string | undefined;
  lastRestoreWarning: string | undefined;
  noticeCount = 0;

  constructor(
    private readonly store: MarkStore,
    private readonly service: SymbolService,
  ) {}

  record(removals: readonly FolderRemoval[]): RemovalBatch | undefined {
    const batch = this.history.push(
      removals.map((r) => ({
        folderKey: uriKey(r.folder.uri),
        bookmarks: r.bookmarks,
        symbols: r.symbols,
      })),
    );
    if (!batch) {
      return undefined;
    }
    const single = singleRemovedTitle(batch.folders);
    const total = batchTotalCount(batch.folders);
    const message =
      single !== undefined
        ? vscode.l10n.t('Bookmark removed: {0}', single)
        : vscode.l10n.t('Removed {0} bookmarks', total);
    this.lastNotice = message;
    this.noticeCount++;
    const undo = vscode.l10n.t('Undo');
    void vscode.window.showInformationMessage(message, undo).then((pick) => {
      if (pick === undo) {
        void this.restoreBatch(batch.id);
      }
    });
    return batch;
  }

  async restoreBatch(batchId: number): Promise<UndoRestoreResult> {
    const batch = this.history.markRestored(batchId);
    if (!batch) {
      return { restored: 0, skipped: 0, numbersDropped: 0, folderMissing: 0, alreadyRestored: true };
    }
    this.lastRestoreStatus = undefined;
    this.lastRestoreWarning = undefined;
    const foldersByKey = new Map((vscode.workspace.workspaceFolders ?? []).map((f) => [uriKey(f.uri), f]));
    let totalRestored = 0;
    let totalSkipped = 0;
    let totalNumbersDropped = 0;
    let totalFolderMissing = 0;
    let anyWriteSucceeded = false;
    let anyBroken = false;

    for (const snap of batch.folders) {
      const folder = foldersByKey.get(snap.folderKey);
      if (!folder) {
        totalFolderMissing += snap.bookmarks.length + snap.symbols.length;
        continue;
      }
      if (this.store.isBroken(folder) && !(await this.store.ensureWritable(folder))) {
        anyBroken = true;
        this.store.showBrokenError(folder);
        continue;
      }
      const bookmarks = await this.relocateSnapshots(folder, snap.bookmarks);
      const { occupiedLines, symbolLines } = await this.collectOccupiedLines(folder, bookmarks, snap.symbols);
      let folderResult = { restored: 0, skipped: 0, numbersDropped: 0 };
      const ok = await this.store.update(folder, (data) => {
        const r = restoreBookmarksInStore(
          data,
          { bookmarks, symbols: snap.symbols },
          { occupiedLines, symbolLines, usedNumbers: new Set(this.store.numbered().keys()), isVisible: (b) => this.store.isVisible(folder, b) },
        );
        folderResult = { restored: r.restored, skipped: r.skipped, numbersDropped: r.numbersDropped };
        return r.data;
      });
      if (folderResult.restored > 0 && ok) {
        anyWriteSucceeded = true;
        totalRestored += folderResult.restored;
        totalNumbersDropped += folderResult.numbersDropped;
      }
      totalSkipped += folderResult.skipped;
    }

    if (anyBroken && !anyWriteSucceeded && totalSkipped === 0) {
      this.history.unmarkRestored(batch.id);
    }

    if (totalRestored > 0 || totalSkipped > 0) {
      const msg =
        totalSkipped > 0
          ? vscode.l10n.t('Restored {0} bookmark(s) ({1} skipped: already bookmarked)', totalRestored, totalSkipped)
          : vscode.l10n.t('Restored {0} bookmark(s)', totalRestored);
      this.lastRestoreStatus = msg;
      vscode.window.setStatusBarMessage(`$(bookmark) ${msg}`, 4000);
    }
    if (totalFolderMissing > 0) {
      const warning = vscode.l10n.t(
        '{0} bookmark(s) were not restored because their folder is no longer in the workspace.',
        totalFolderMissing,
      );
      this.lastRestoreWarning = warning;
      void vscode.window.showWarningMessage(warning);
    }

    return { restored: totalRestored, skipped: totalSkipped, numbersDropped: totalNumbersDropped, folderMissing: totalFolderMissing };
  }

  async undoLast(): Promise<UndoRestoreResult | undefined> {
    const latest = this.history.latest();
    if (!latest) {
      return undefined;
    }
    return this.restoreBatch(latest.id);
  }

  clear(): void {
    this.history.clear();
    this.lastNotice = undefined;
    this.lastRestoreStatus = undefined;
    this.lastRestoreWarning = undefined;
    this.noticeCount = 0;
  }

  private async relocateSnapshots(folder: vscode.WorkspaceFolder, bookmarks: readonly LineBookmark[]): Promise<LineBookmark[]> {
    const result = bookmarks.map((b) => ({ ...b }));
    const movable = result.filter((b) => b.status !== 'notOnBranch' && this.store.isVisible(folder, b));
    for (const rel of new Set(movable.map((b) => b.file))) {
      const src = await loadSource(this.store.uriOf(folder, rel));
      if (!src) {
        continue;
      }
      const parsed = await this.service.getForSource(src, { skipLsp: !src.document }).catch(() => undefined);
      const mine = movable.filter((b) => b.file === rel);
      const found = new Map(checkLineBookmarks(mine, splitLines(src.text), parsed?.symbols ?? []).map((r) => [r.id, r]));
      for (const b of mine) {
        const r = found.get(b.id);
        if (!r) {
          continue;
        }
        b.line = r.line;
        if (r.status === 'lost') {
          b.status = 'lost';
        } else if (b.status === 'lost' && b.anchor) {
          delete b.status;
        }
      }
    }
    return result;
  }

  private async collectOccupiedLines(
    folder: vscode.WorkspaceFolder,
    bookmarks: readonly LineBookmark[],
    symbols: readonly SymbolMark[],
  ): Promise<{ occupiedLines: Map<string, Set<number>>; symbolLines: Map<string, number> }> {
    const occupiedLines = new Map<string, Set<number>>();
    const symbolLines = new Map<string, number>();
    const files = new Set<string>([...bookmarks.map((b) => b.file), ...symbols.map((s) => s.file)]);
    const favsInFolder = this.store
      .allFavorites()
      .filter((f) => f.folder === folder && this.store.favoriteShown(f.mark));

    for (const rel of files) {
      const uri = this.store.uriOf(folder, rel);
      const lines = new Set<number>();
      for (const b of this.store.shownBookmarksFor(uri)) {
        lines.add(b.line);
      }
      const fileFavs = favsInFolder.filter((f) => f.mark.file === rel);
      const restoringSymbols = symbols.filter((s) => s.file === rel);
      if (fileFavs.length || restoringSymbols.length) {
        const parsed = await this.service.getForUri(uri);
        for (const f of fileFavs) {
          const sym = parsed && findByPath(parsed.symbols, f.mark.path, f.mark.kind);
          if (sym) {
            lines.add(sym.nameLine);
          }
        }
        if (parsed) {
          for (const sm of restoringSymbols) {
            const sym = findByPath(parsed.symbols, sm.path, sm.kind);
            if (sym) {
              symbolLines.set(symbolLineKey(sm), sym.nameLine);
            }
          }
        }
      }
      occupiedLines.set(rel, lines);
    }

    return { occupiedLines, symbolLines };
  }
}
