/**
 * 移除書籤後的「復原」通知與多資料夾復原流程。
 * 通知本身不阻塞移除指令；即使收進通知中心後再點擊「復原」仍可照常復原。
 */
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

/** 單一工作區資料夾剛被移除的書籤快照（供 BookmarkRemovalUndo.record 使用）。 */
export interface FolderRemoval {
  folder: vscode.WorkspaceFolder;
  bookmarks: LineBookmark[];
  symbols: SymbolMark[];
}

/** 一次復原操作的統計結果。 */
export interface UndoRestoreResult {
  restored: number;
  /** 該行已有看得到的書籤（或已經是書籤）而略過的數量。 */
  skipped: number;
  numbersDropped: number;
  /** 所在的工作區資料夾已移除、無法放回的數量（不算在 skipped 裡）。 */
  folderMissing: number;
  alreadyRestored?: boolean;
}

export class BookmarkRemovalUndo {
  private readonly history = new RemovalUndoHistory();
  /** 給測試用：最近一次跳出的移除通知文字。 */
  lastNotice: string | undefined;
  /** 給測試用：最近一次復原顯示在狀態列的文字。 */
  lastRestoreStatus: string | undefined;
  /** 給測試用：最近一次復原跳出的警告文字（資料夾已不在工作區）。 */
  lastRestoreWarning: string | undefined;
  /** 給測試用：跳出移除通知的累計次數。 */
  noticeCount = 0;

  constructor(
    private readonly store: MarkStore,
    private readonly service: SymbolService,
  ) {}

  /** 記錄剛移除的書籤快照，並顯示不阻塞指令的復原通知。 */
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

  /** 復原指定批次的移除；已復原過或找不到時不做任何事。 */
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
        // 移除後這個資料夾被移出工作區：另外計數，不要說成「已有書籤」
        totalFolderMissing += snap.bookmarks.length + snap.symbols.length;
        continue;
      }
      if (this.store.isBroken(folder) && !(await this.store.ensureWritable(folder))) {
        anyBroken = true;
        this.store.showBrokenError(folder);
        continue;
      }
      // 移除後檔案可能又改過（例如在上方加了幾行）：先依記得的內容找回原本那一行，再判斷衝突
      const bookmarks = await this.relocateSnapshots(folder, snap.bookmarks);
      const { occupiedLines, symbolLines } = await this.collectOccupiedLines(folder, bookmarks, snap.symbols);
      let folderResult = { restored: 0, skipped: 0, numbersDropped: 0 };
      const ok = await this.store.update(folder, (data) => {
        // 回呼是同步執行的：在這裡取當下已用的號碼，前面等待期間（連點兩則通知、另外指派號碼）的變動才算得進去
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

    // 全部因書籤檔損毀寫入失敗時，允許使用者修好檔案後再試一次
    if (anyBroken && !anyWriteSucceeded && totalSkipped === 0) {
      // 書籤檔損毀而什麼都沒寫進去：允許修好後再試一次（沒有寫入任何東西，重試不會重複放回）。
      // 不提早結束：同一批裡資料夾已不在的部分照樣要跳警告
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
      // 有書籤放不回去：用警告通知說明原因，狀態列只講放回了幾個
      const warning = vscode.l10n.t(
        '{0} bookmark(s) were not restored because their folder is no longer in the workspace.',
        totalFolderMissing,
      );
      this.lastRestoreWarning = warning;
      void vscode.window.showWarningMessage(warning);
    }

    return { restored: totalRestored, skipped: totalSkipped, numbersDropped: totalNumbersDropped, folderMissing: totalFolderMissing };
  }

  /** 復原最近一次移除（供內部指令與整合測試呼叫）。 */
  async undoLast(): Promise<UndoRestoreResult | undefined> {
    const latest = this.history.latest();
    if (!latest) {
      return undefined;
    }
    return this.restoreBatch(latest.id);
  }

  /** 清空復原紀錄與測試觀測欄位（供整合測試重置工作區用）。 */
  clear(): void {
    this.history.clear();
    this.lastNotice = undefined;
    this.lastRestoreStatus = undefined;
    this.lastRestoreWarning = undefined;
    this.noticeCount = 0;
  }

  /**
   * 依檔案目前的內容重新定位待復原的行號書籤（同 CLI：記得的那一行內容相同就不動，不同就在附近找，找不到標成需確認）。
   * 不在此分支的書籤、讀不到的檔案（例如已刪除）照快照原樣放回。
   */
  private async relocateSnapshots(folder: vscode.WorkspaceFolder, bookmarks: readonly LineBookmark[]): Promise<LineBookmark[]> {
    const result = bookmarks.map((b) => ({ ...b }));
    // 只屬於別的分支的書籤：位置與 anchor 對應的是那個分支的內容，不拿目前分支的內容去找
    const movable = result.filter((b) => b.status !== 'notOnBranch' && this.store.isVisible(folder, b));
    for (const rel of new Set(movable.map((b) => b.file))) {
      // 開著的檔案用編輯中的內容（含未存檔的修改），沒開的直接讀磁碟：不把檔案載入編輯器、不觸發其他監聽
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
          // 原本需確認、現在依記得的內容找到了：不再需確認（沒有 anchor 的只是把行號限制在檔案內，維持原狀）
          delete b.status;
        }
      }
    }
    return result;
  }

  /** 計算這個資料夾相關檔案目前畫面上看得到的書籤所在行，以及待復原函式書籤的目前名稱行號。 */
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
          // 找不到函式（已刪除、讀不到檔）的函式書籤行號旁沒有圖示，不算占住那一行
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
