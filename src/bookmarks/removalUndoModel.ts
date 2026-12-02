/**
 * 移除書籤後的復原純邏輯（不依賴 vscode，方便單元測試）。
 * 負責深拷貝書籤快照、依規則放回 StoreData 並處理行衝突、號碼衝突與重複復原。
 */
import { addBookmark, findBookmark, findMark, MarkKey, StoreData, SymbolMark } from '../storage/marks';
import { LineBookmark } from './model';
import { lineBookmarkTitle, symbolBookmarkTitle } from './sort';

/** 單一工作區資料夾在一次移除操作中被移除的書籤快照。 */
export interface RemovedFolderSnapshot {
  folderKey: string;
  bookmarks: LineBookmark[];
  symbols: SymbolMark[];
}

/** 一次移除操作對應的復原批次（可跨多個工作區資料夾）。 */
export interface RemovalBatch {
  id: number;
  folders: RemovedFolderSnapshot[];
  restored: boolean;
}

/** 復原單一資料夾時的環境資訊。 */
export interface RestoreOptions {
  /** 每個檔案（相對路徑）目前畫面上已有看得到的書籤的行號集合（0 起算）。 */
  occupiedLines: ReadonlyMap<string, ReadonlySet<number>>;
  /** 函式書籤目前的名稱行號（鍵為 symbolLineKey）；未提供時退回 mark.line。 */
  symbolLines?: ReadonlyMap<string, number>;
  /** 整個視窗目前已使用的號碼（1～9）；成功放回帶號碼的書籤時會將該號碼加入此集合。 */
  usedNumbers: Set<number>;
  /** 行號書籤在目前分支看不看得到（只屬於別的分支的看不到，不檢查行衝突）；未提供時視為看得到。 */
  isVisible?: (b: LineBookmark) => boolean;
}

/** 單一資料夾復原結果。 */
export interface RestoreFolderResult {
  data: StoreData;
  restored: number;
  skipped: number;
  numbersDropped: number;
}

/** 深拷貝行號書籤，避免後續修改影響復原快照。 */
export function cloneLineBookmark(b: LineBookmark): LineBookmark {
  const copy: LineBookmark = { id: b.id, file: b.file, line: b.line };
  if (b.label !== undefined) {
    copy.label = b.label;
  }
  if (b.tags !== undefined) {
    copy.tags = [...b.tags];
  }
  if (b.note !== undefined) {
    copy.note = b.note;
  }
  if (b.anchor !== undefined) {
    copy.anchor = {
      text: b.anchor.text,
      before: [...b.anchor.before],
      after: [...b.anchor.after],
      ...(b.anchor.symbolPath !== undefined ? { symbolPath: b.anchor.symbolPath } : {}),
      ...(b.anchor.symbolOffset !== undefined ? { symbolOffset: b.anchor.symbolOffset } : {}),
    };
  }
  if (b.status !== undefined) {
    copy.status = b.status;
  }
  if (b.positions !== undefined) {
    const positions: NonNullable<LineBookmark['positions']> = {};
    for (const [branch, pos] of Object.entries(b.positions)) {
      positions[branch] = pos.status !== undefined ? { line: pos.line, status: pos.status } : { line: pos.line };
    }
    copy.positions = positions;
  }
  if (b.scope !== undefined) {
    copy.scope = b.scope;
  }
  if (b.homeBranch !== undefined) {
    copy.homeBranch = b.homeBranch;
  }
  if (b.source !== undefined) {
    copy.source = { ...b.source };
  }
  if (b.symbol !== undefined) {
    copy.symbol = { ...b.symbol };
  }
  if (b.number !== undefined) {
    copy.number = b.number;
  }
  if (b.color !== undefined) {
    copy.color = b.color;
  }
  if (b.createdAt !== undefined) {
    copy.createdAt = b.createdAt;
  }
  return copy;
}

/** 深拷貝函式標記快照。 */
export function cloneSymbolMark(m: SymbolMark): SymbolMark {
  const copy: SymbolMark = { file: m.file, path: m.path, kind: m.kind };
  if (m.favorite !== undefined) {
    copy.favorite = m.favorite;
  }
  if (m.alias !== undefined) {
    copy.alias = m.alias;
  }
  if (m.note !== undefined) {
    copy.note = m.note;
  }
  if (m.tags !== undefined) {
    copy.tags = [...m.tags];
  }
  if (m.number !== undefined) {
    copy.number = m.number;
  }
  if (m.color !== undefined) {
    copy.color = m.color;
  }
  if (m.line !== undefined) {
    copy.line = m.line;
  }
  if (m.addedAt !== undefined) {
    copy.addedAt = m.addedAt;
  }
  return copy;
}

/** 依 id 取出書籤在寫入前的快照（已不在資料裡的略過）。在 store.update 的回呼裡呼叫，取得的就是實際被移除的內容。 */
export function snapshotBookmarks(data: StoreData, ids: readonly string[]): LineBookmark[] {
  return ids.flatMap((id) => {
    const b = findBookmark(data, id);
    return b ? [cloneLineBookmark(b)] : [];
  });
}

/** 比對寫入前後的資料，取出被取消書籤的函式標記（取消前的完整內容）。 */
export function removedFavorites(before: StoreData, after: StoreData): SymbolMark[] {
  if (before.symbols === after.symbols) {
    return [];
  }
  return before.symbols.filter((m) => m.favorite && !findMark(after, m)?.favorite).map(cloneSymbolMark);
}

/** 函式標記在 symbolLines 對照表中的鍵。 */
export function symbolLineKey(key: MarkKey): string {
  return `${key.file}\u0000${key.path}\u0000${key.kind}`;
}

/** 計算一批移除快照的書籤總數（行號書籤＋函式書籤）。 */
export function batchTotalCount(
  folders: readonly { bookmarks: readonly LineBookmark[]; symbols: readonly SymbolMark[] }[],
): number {
  let total = 0;
  for (const f of folders) {
    total += f.bookmarks.length + f.symbols.length;
  }
  return total;
}

/** 只有一筆被移除時，取得它的顯示名稱（供單筆通知訊息使用）；多筆或零筆時回傳 undefined。 */
export function singleRemovedTitle(
  folders: readonly { bookmarks: readonly LineBookmark[]; symbols: readonly SymbolMark[] }[],
): string | undefined {
  if (batchTotalCount(folders) !== 1) {
    return undefined;
  }
  for (const f of folders) {
    if (f.bookmarks.length === 1) {
      return lineBookmarkTitle(f.bookmarks[0]);
    }
    if (f.symbols.length === 1) {
      return symbolBookmarkTitle(f.symbols[0]);
    }
  }
  return undefined;
}

function sameKey(a: MarkKey, b: MarkKey): boolean {
  return a.file === b.file && a.path === b.path && a.kind === b.kind;
}

/** 把單一函式書籤快照放回 StoreData：保留現有的 alias／note，並還原被移除清掉的 favorite／addedAt／tags／color／number。 */
function restoreSymbolMark(data: StoreData, snap: SymbolMark, number: number | undefined): StoreData {
  const existing = findMark(data, snap);
  const next: SymbolMark = existing
    ? { ...existing }
    : {
        file: snap.file,
        path: snap.path,
        kind: snap.kind,
        ...(snap.alias !== undefined ? { alias: snap.alias } : {}),
        ...(snap.note !== undefined ? { note: snap.note } : {}),
      };
  next.favorite = true;
  if (snap.addedAt !== undefined) {
    next.addedAt = snap.addedAt;
  } else {
    delete next.addedAt;
  }
  if (snap.tags?.length) {
    next.tags = [...snap.tags];
  } else {
    delete next.tags;
  }
  if (snap.color !== undefined) {
    next.color = snap.color;
  } else {
    delete next.color;
  }
  if (number !== undefined) {
    next.number = number;
  } else {
    delete next.number;
  }
  if (next.line === undefined && snap.line !== undefined) {
    next.line = snap.line;
  }
  const others = data.symbols.filter((m) => !sameKey(m, snap));
  return { ...data, symbols: [...others, next] };
}

/**
 * 將一個資料夾的移除快照放回 StoreData：
 * - 行號書籤原樣放回（id、名稱、備註、標籤、號碼、顏色、建立時間、錨點、分支範圍與來源）
 * - 函式書籤還原 favorite、addedAt、tags、color、number（並保留既有 alias／note）
 * - 目標行目前已有看得到的書籤（或同 id／同函式已是書籤）時略過
 * - 號碼已被其他書籤使用時照樣放回但不帶號碼
 * - 不自動加入目前的書籤組
 */
export function restoreBookmarksInStore(
  data: StoreData,
  snapshot: { bookmarks: readonly LineBookmark[]; symbols: readonly SymbolMark[] },
  options: RestoreOptions,
): RestoreFolderResult {
  let next = data;
  let restored = 0;
  let skipped = 0;
  let numbersDropped = 0;
  // 同一批先放回的書籤也會占住那一行（例如兩個書籤重新定位到同一行）：另外累加，不改呼叫端的集合
  const placed = new Map<string, Set<number>>();
  const isOccupied = (file: string, line: number) => !!(placed.get(file)?.has(line) || options.occupiedLines.get(file)?.has(line));
  const occupy = (file: string, line: number) => {
    const set = placed.get(file) ?? new Set<number>();
    set.add(line);
    placed.set(file, set);
  };
  const visible = options.isVisible ?? (() => true);

  for (const bm of snapshot.bookmarks) {
    if (findBookmark(next, bm.id)) {
      skipped++;
      continue;
    }
    const shown = bm.status !== 'notOnBranch' && visible(bm);
    if (shown && isOccupied(bm.file, bm.line)) {
      skipped++;
      continue;
    }
    // 需確認的書籤可能被限制到同一行（例如檔案變短）：不占位，免得互相擋掉而遺失
    if (shown && bm.status !== 'lost') {
      occupy(bm.file, bm.line);
    }
    const copy = cloneLineBookmark(bm);
    if (copy.number !== undefined) {
      if (options.usedNumbers.has(copy.number)) {
        delete copy.number;
        numbersDropped++;
      } else {
        options.usedNumbers.add(copy.number);
      }
    }
    next = addBookmark(next, copy);
    restored++;
  }

  for (const sm of snapshot.symbols) {
    const existing = findMark(next, sm);
    if (existing?.favorite) {
      skipped++;
      continue;
    }
    // 有傳 symbolLines 時只認目前找得到的函式：找不到的（已刪除）沒有有效行號，不檢查衝突也不占位
    const line = options.symbolLines ? options.symbolLines.get(symbolLineKey(sm)) : (existing?.line ?? sm.line);
    if (line !== undefined && isOccupied(sm.file, line)) {
      skipped++;
      continue;
    }
    if (line !== undefined) {
      occupy(sm.file, line);
    }
    let num = sm.number;
    if (num !== undefined) {
      if (options.usedNumbers.has(num)) {
        num = undefined;
        numbersDropped++;
      } else {
        options.usedNumbers.add(num);
      }
    }
    next = restoreSymbolMark(next, sm, num);
    restored++;
  }

  return { data: next, restored, skipped, numbersDropped };
}

/** 記住最近多次移除的復原批次（預設保留最近 20 筆），防止重複復原。 */
export class RemovalUndoHistory {
  private readonly batches: RemovalBatch[] = [];
  private nextId = 1;

  constructor(private readonly maxBatches = 20) {}

  push(folders: readonly RemovedFolderSnapshot[]): RemovalBatch | undefined {
    const nonEmpty: RemovedFolderSnapshot[] = [];
    for (const f of folders) {
      if (f.bookmarks.length || f.symbols.length) {
        nonEmpty.push({
          folderKey: f.folderKey,
          bookmarks: f.bookmarks.map(cloneLineBookmark),
          symbols: f.symbols.map(cloneSymbolMark),
        });
      }
    }
    if (!nonEmpty.length) {
      return undefined;
    }
    const batch: RemovalBatch = { id: this.nextId++, folders: nonEmpty, restored: false };
    this.batches.push(batch);
    if (this.batches.length > this.maxBatches) {
      this.batches.splice(0, this.batches.length - this.maxBatches);
    }
    return batch;
  }

  get(id: number): RemovalBatch | undefined {
    return this.batches.find((b) => b.id === id);
  }

  latest(): RemovalBatch | undefined {
    return this.batches[this.batches.length - 1];
  }

  /** 標記批次已復原；找不到或已經復原過時回傳 undefined。 */
  markRestored(id: number): RemovalBatch | undefined {
    const batch = this.get(id);
    if (!batch || batch.restored) {
      return undefined;
    }
    batch.restored = true;
    return batch;
  }

  /** 復原失敗時取消已復原標記，讓使用者修正問題後可再試。 */
  unmarkRestored(id: number): void {
    const batch = this.get(id);
    if (batch) {
      batch.restored = false;
    }
  }

  clear(): void {
    this.batches.length = 0;
  }
}
