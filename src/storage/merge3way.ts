/**
 * 三方合併（base、local、disk）純函式：
 * - base：上次與磁碟同步的基準內容
 * - local：編輯器記憶體中的目前內容（可能含延後存檔期間的行號平移、函式改名、編輯操作等）
 * - disk：磁碟上最新內容（例如 AI Agent 透過 CLI 寫入的變更）
 *
 * 不依賴編輯器（vscode），不修改任何輸入物件。
 * 衝突原則：
 * 1. 同欄位兩邊都改且值不同 → 以 disk（AI／CLI）為準。
 * 2. disk 刪掉的項目 → 維持刪除，不復活（即使 local 有改動）。
 * 3. local 刪掉、disk 未改 → 刪除；local 刪掉、disk 有改 → 以 disk 為準保留。
 */
import { BookmarkAnchor, BranchPosition, LineBookmark } from '../bookmarks/model';
import { MarkKey, serializeStore, StoreData, SymbolMark } from './marks';

/** 深度相等比較：忽略物件鍵順序，並將「缺少鍵」與「值為 undefined」視為相同。 */
function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) {
        return false;
      }
    }
    return true;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(objA), ...Object.keys(objB)]);
  for (const k of keys) {
    if (!deepEqual(objA[k], objB[k])) {
      return false;
    }
  }
  return true;
}

/** 單一欄位（或欄位群組）的三方比較：只有一邊與 base 不同就取那一邊；兩邊都不同時取 disk。 */
function pickThreeWay<T>(baseVal: T, localVal: T, diskVal: T): T {
  const localChanged = !deepEqual(localVal, baseVal);
  const diskChanged = !deepEqual(diskVal, baseVal);
  if (!localChanged && !diskChanged) {
    return diskVal;
  }
  if (localChanged && !diskChanged) {
    return localVal;
  }
  return diskVal;
}

function normTags(tags: readonly string[] | undefined): string[] | undefined {
  return tags && tags.length > 0 ? [...tags] : undefined;
}

function normStatus(status: LineBookmark['status']): 'lost' | 'notOnBranch' | undefined {
  return status === 'lost' || status === 'notOnBranch' ? status : undefined;
}

function cloneAnchor(a: BookmarkAnchor | undefined): BookmarkAnchor | undefined {
  if (!a) {
    return undefined;
  }
  const out: BookmarkAnchor = {
    text: a.text,
    before: [...a.before],
    after: [...a.after],
  };
  if (a.symbolPath !== undefined) {
    out.symbolPath = a.symbolPath;
  }
  if (a.symbolOffset !== undefined) {
    out.symbolOffset = a.symbolOffset;
  }
  return out;
}

function clonePositions(p: Record<string, BranchPosition> | undefined): Record<string, BranchPosition> | undefined {
  if (!p) {
    return undefined;
  }
  const entries = Object.entries(p);
  if (entries.length === 0) {
    return undefined;
  }
  const out: Record<string, BranchPosition> = {};
  for (const [branch, pos] of entries) {
    out[branch] = pos.status ? { line: pos.line, status: pos.status } : { line: pos.line };
  }
  return out;
}

function cloneBookmark(b: LineBookmark): LineBookmark {
  const out: LineBookmark = { id: b.id, file: b.file, line: b.line };
  if (b.label !== undefined) {
    out.label = b.label;
  }
  const tags = normTags(b.tags);
  if (tags) {
    out.tags = tags;
  }
  if (b.note !== undefined) {
    out.note = b.note;
  }
  const anchor = cloneAnchor(b.anchor);
  if (anchor) {
    out.anchor = anchor;
  }
  const status = normStatus(b.status);
  if (status) {
    out.status = status;
  }
  const positions = clonePositions(b.positions);
  if (positions) {
    out.positions = positions;
  }
  if (b.scope === 'branch' && b.homeBranch) {
    out.scope = 'branch';
    out.homeBranch = b.homeBranch;
  }
  if (b.source) {
    out.source = { ...b.source };
  }
  if (b.symbol) {
    out.symbol = { ...b.symbol };
  }
  if (b.number !== undefined) {
    out.number = b.number;
  }
  if (b.color !== undefined) {
    out.color = b.color;
  }
  if (b.createdAt !== undefined) {
    out.createdAt = b.createdAt;
  }
  return out;
}

function bookmarkEqual(a: LineBookmark, b: LineBookmark): boolean {
  return deepEqual(cloneBookmark(a), cloneBookmark(b));
}

interface PositionGroup {
  line: number;
  anchor: BookmarkAnchor | undefined;
  status: 'lost' | 'notOnBranch' | undefined;
}

function positionGroupOf(b: LineBookmark): PositionGroup {
  return {
    line: b.line,
    anchor: cloneAnchor(b.anchor),
    status: normStatus(b.status),
  };
}

interface ScopeGroup {
  scope: 'branch' | undefined;
  homeBranch: string | undefined;
}

function scopeGroupOf(b: LineBookmark): ScopeGroup {
  return b.scope === 'branch' && b.homeBranch
    ? { scope: 'branch', homeBranch: b.homeBranch }
    : { scope: undefined, homeBranch: undefined };
}

/** 合併三方皆存在的同一筆行號書籤。 */
function mergeLineBookmark(
  base: LineBookmark,
  local: LineBookmark,
  disk: LineBookmark,
): { bookmark: LineBookmark; numberFromDisk: boolean } {
  const pos = pickThreeWay(positionGroupOf(base), positionGroupOf(local), positionGroupOf(disk));
  const scope = pickThreeWay(scopeGroupOf(base), scopeGroupOf(local), scopeGroupOf(disk));

  const out: LineBookmark = {
    id: disk.id,
    file: pickThreeWay(base.file, local.file, disk.file),
    line: pos.line,
  };
  const label = pickThreeWay(base.label, local.label, disk.label);
  if (label !== undefined) {
    out.label = label;
  }
  const tags = pickThreeWay(normTags(base.tags), normTags(local.tags), normTags(disk.tags));
  if (tags) {
    out.tags = [...tags];
  }
  const note = pickThreeWay(base.note, local.note, disk.note);
  if (note !== undefined) {
    out.note = note;
  }
  if (pos.anchor) {
    out.anchor = cloneAnchor(pos.anchor);
  }
  if (pos.status) {
    out.status = pos.status;
  }
  const positions = pickThreeWay(clonePositions(base.positions), clonePositions(local.positions), clonePositions(disk.positions));
  if (positions) {
    out.positions = clonePositions(positions);
  }
  if (scope.scope === 'branch' && scope.homeBranch) {
    out.scope = 'branch';
    out.homeBranch = scope.homeBranch;
  }
  const source = pickThreeWay(base.source, local.source, disk.source);
  if (source) {
    out.source = { ...source };
  }
  const symbol = pickThreeWay(base.symbol, local.symbol, disk.symbol);
  if (symbol) {
    out.symbol = { ...symbol };
  }
  const number = pickThreeWay(base.number, local.number, disk.number);
  if (number !== undefined) {
    out.number = number;
  }
  const color = pickThreeWay(base.color, local.color, disk.color);
  if (color !== undefined) {
    out.color = color;
  }
  const createdAt = pickThreeWay(base.createdAt, local.createdAt, disk.createdAt);
  if (createdAt !== undefined) {
    out.createdAt = createdAt;
  }
  return { bookmark: out, numberFromDisk: out.number !== undefined && disk.number === out.number };
}

function symbolKey(m: MarkKey): string {
  return `${m.file}\u0000${m.kind}\u0000${m.path}`;
}

function cloneSymbolMark(m: SymbolMark): SymbolMark {
  const out: SymbolMark = { file: m.file, path: m.path, kind: m.kind };
  if (m.favorite) {
    out.favorite = true;
  }
  if (m.alias !== undefined) {
    out.alias = m.alias;
  }
  if (m.note !== undefined) {
    out.note = m.note;
  }
  if (m.favorite) {
    const tags = normTags(m.tags);
    if (tags) {
      out.tags = tags;
    }
    if (m.number !== undefined) {
      out.number = m.number;
    }
    if (m.color !== undefined) {
      out.color = m.color;
    }
    if (m.addedAt !== undefined) {
      out.addedAt = m.addedAt;
    }
  }
  if (m.line !== undefined) {
    out.line = m.line;
  }
  return out;
}

function symbolEqual(a: SymbolMark, b: SymbolMark): boolean {
  return deepEqual(cloneSymbolMark(a), cloneSymbolMark(b));
}

/** 函式標記除了 path 與 line 之外的內容（用於偵測 ReconcileWatcher 在 local 做的函式改名）。 */
function symbolMetaOf(m: SymbolMark): Record<string, unknown> {
  const c = cloneSymbolMark(m);
  return {
    favorite: c.favorite,
    alias: c.alias,
    note: c.note,
    tags: c.tags,
    number: c.number,
    color: c.color,
    addedAt: c.addedAt,
  };
}

function isNonEmptySymbol(m: SymbolMark): boolean {
  return Boolean(m.favorite || m.alias || m.note);
}

/**
 * 偵測 local 中由 ReconcileWatcher 造成的函式改名（刪舊 key、加新 key）：
 * 條件：同檔案、同 kind、新 key 不存在於 base 與 disk、除了 path 與 line 之外其餘標記內容完全一致，
 * 且舊 key 與新 key 之間為唯一 1 對 1 對應（避免多個候選時誤判）。
 * 回傳 `oldKey -> newKey` 的對照表。
 */
function detectLocalSymbolRenames(
  baseMap: ReadonlyMap<string, SymbolMark>,
  localMap: ReadonlyMap<string, SymbolMark>,
  diskMap: ReadonlyMap<string, SymbolMark>,
): Map<string, string> {
  const removedInLocal: { key: string; mark: SymbolMark; meta: Record<string, unknown> }[] = [];
  for (const [k, m] of baseMap) {
    if (!localMap.has(k)) {
      removedInLocal.push({ key: k, mark: m, meta: symbolMetaOf(m) });
    }
  }
  const addedInLocal: { key: string; mark: SymbolMark; meta: Record<string, unknown> }[] = [];
  for (const [k, m] of localMap) {
    if (!baseMap.has(k) && !diskMap.has(k)) {
      addedInLocal.push({ key: k, mark: m, meta: symbolMetaOf(m) });
    }
  }
  if (!removedInLocal.length || !addedInLocal.length) {
    return new Map();
  }

  const oldToNew = new Map<string, string[]>();
  const newToOld = new Map<string, string[]>();
  for (const r of removedInLocal) {
    for (const a of addedInLocal) {
      if (r.mark.file === a.mark.file && r.mark.kind === a.mark.kind && r.mark.path !== a.mark.path && deepEqual(r.meta, a.meta)) {
        oldToNew.set(r.key, [...(oldToNew.get(r.key) ?? []), a.key]);
        newToOld.set(a.key, [...(newToOld.get(a.key) ?? []), r.key]);
      }
    }
  }

  const pairs = new Map<string, string>();
  for (const [oldK, candidates] of oldToNew) {
    if (candidates.length === 1 && newToOld.get(candidates[0])?.length === 1) {
      pairs.set(oldK, candidates[0]);
    }
  }
  return pairs;
}

/** 合併三方皆存在的同一筆函式標記（亦支援改名情境：local.path 帶入新路徑）。 */
function mergeSymbolMark(
  base: SymbolMark,
  local: SymbolMark,
  disk: SymbolMark,
): { mark: SymbolMark; numberFromDisk: boolean } {
  const path = pickThreeWay(base.path, local.path, disk.path);
  const out: SymbolMark = { file: disk.file, path, kind: disk.kind };

  const favorite = pickThreeWay(Boolean(base.favorite), Boolean(local.favorite), Boolean(disk.favorite));
  if (favorite) {
    out.favorite = true;
  }
  const alias = pickThreeWay(base.alias, local.alias, disk.alias);
  if (alias !== undefined) {
    out.alias = alias;
  }
  const note = pickThreeWay(base.note, local.note, disk.note);
  if (note !== undefined) {
    out.note = note;
  }
  const line = pickThreeWay(base.line, local.line, disk.line);
  if (line !== undefined) {
    out.line = line;
  }
  // 沿用 marks.ts 語意：只有 favorite 為 true 時才保留 tags、number、color、addedAt
  if (favorite) {
    const tags = pickThreeWay(normTags(base.tags), normTags(local.tags), normTags(disk.tags));
    if (tags) {
      out.tags = [...tags];
    }
    const number = pickThreeWay(base.number, local.number, disk.number);
    if (number !== undefined) {
      out.number = number;
    }
    const color = pickThreeWay(base.color, local.color, disk.color);
    if (color !== undefined) {
      out.color = color;
    }
    const addedAt = pickThreeWay(base.addedAt, local.addedAt, disk.addedAt);
    if (addedAt !== undefined) {
      out.addedAt = addedAt;
    }
  }
  return { mark: out, numberFromDisk: out.number !== undefined && Boolean(disk.favorite) && disk.number === out.number };
}

function mergeTagColors(
  base: Record<string, string> | undefined,
  local: Record<string, string> | undefined,
  disk: Record<string, string> | undefined,
): Record<string, string> | undefined {
  const keys = new Set([
    ...Object.keys(base ?? {}),
    ...Object.keys(local ?? {}),
    ...Object.keys(disk ?? {}),
  ]);
  const out: Record<string, string> = {};
  for (const k of keys) {
    const val = pickThreeWay(base?.[k], local?.[k], disk?.[k]);
    if (val !== undefined) {
      out[k] = val;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * 三方合併書籤資料，回傳新物件（輸入完全不被修改）；
 * 若合併結果與 `disk` 完全相同，直接回傳 `disk`。
 */
export function mergeThreeWay(base: StoreData, local: StoreData, disk: StoreData): StoreData {
  // 1. 行號書籤（以 id 對齊）
  const baseBm = new Map((base.bookmarks ?? []).map((b) => [b.id, b]));
  const localBm = new Map((local.bookmarks ?? []).map((b) => [b.id, b]));
  const diskBm = new Map((disk.bookmarks ?? []).map((b) => [b.id, b]));

  const bmIds = new Set<string>([...diskBm.keys(), ...localBm.keys(), ...baseBm.keys()]);
  const mergedBookmarks: { bookmark: LineBookmark; numberFromDisk: boolean }[] = [];
  for (const id of bmIds) {
    const b = baseBm.get(id);
    const l = localBm.get(id);
    const d = diskBm.get(id);
    if (!b) {
      // 新增項目：disk 優先（若同 id 兩邊都新增，取 disk）
      if (d) {
        const copy = cloneBookmark(d);
        mergedBookmarks.push({ bookmark: copy, numberFromDisk: copy.number !== undefined });
      } else if (l) {
        mergedBookmarks.push({ bookmark: cloneBookmark(l), numberFromDisk: false });
      }
      continue;
    }
    if (!d) {
      // base 有、disk 刪掉：維持刪除（決定 2，不論 local 有沒有改）
      continue;
    }
    if (!l) {
      // base 有、local 刪掉：disk 未改則刪除；disk 有改則以 disk 為準保留
      if (!bookmarkEqual(d, b)) {
        const copy = cloneBookmark(d);
        mergedBookmarks.push({ bookmark: copy, numberFromDisk: copy.number !== undefined });
      }
      continue;
    }
    mergedBookmarks.push(mergeLineBookmark(b, l, d));
  }

  // 2. 函式標記（以 file + path + kind 對齊，含 ReconcileWatcher 改名偵測）
  const baseSym = new Map(base.symbols.map((m) => [symbolKey(m), m]));
  const localSym = new Map(local.symbols.map((m) => [symbolKey(m), m]));
  const diskSym = new Map(disk.symbols.map((m) => [symbolKey(m), m]));

  const renames = detectLocalSymbolRenames(baseSym, localSym, diskSym);
  const renamedNewKeys = new Set(renames.values());
  const mergedSymbols: { mark: SymbolMark; numberFromDisk: boolean }[] = [];

  // 先處理偵測到的函式改名
  for (const [oldK, newK] of renames) {
    const b = baseSym.get(oldK)!;
    const l = localSym.get(newK)!;
    const d = diskSym.get(oldK);
    if (!d) {
      // disk 已刪掉舊 key：維持刪除（決定 2，不復活成新 key）
      continue;
    }
    const merged = mergeSymbolMark(b, l, d);
    if (isNonEmptySymbol(merged.mark)) {
      mergedSymbols.push(merged);
    }
  }

  // 再處理其餘所有函式標記
  const symKeys = new Set<string>([...diskSym.keys(), ...localSym.keys(), ...baseSym.keys()]);
  for (const k of symKeys) {
    if (renames.has(k) || renamedNewKeys.has(k)) {
      continue;
    }
    const b = baseSym.get(k);
    const l = localSym.get(k);
    const d = diskSym.get(k);
    let entry: { mark: SymbolMark; numberFromDisk: boolean } | undefined;
    if (!b) {
      if (d) {
        const copy = cloneSymbolMark(d);
        entry = { mark: copy, numberFromDisk: copy.number !== undefined };
      } else if (l) {
        entry = { mark: cloneSymbolMark(l), numberFromDisk: false };
      }
    } else if (!d) {
      // base 有、disk 刪掉：維持刪除（決定 2）
      continue;
    } else if (!l) {
      // base 有、local 刪掉：disk 未改則刪除；disk 有改則以 disk 為準保留
      if (!symbolEqual(d, b)) {
        const copy = cloneSymbolMark(d);
        entry = { mark: copy, numberFromDisk: copy.number !== undefined };
      }
    } else {
      entry = mergeSymbolMark(b, l, d);
    }
    if (entry && isNonEmptySymbol(entry.mark)) {
      mergedSymbols.push(entry);
    }
  }

  // 3. 號碼去重（1～9）：重複時優先保留來自 disk 的號碼，拿掉另一筆的
  const usedNumbers = new Set<number>();
  // 第一輪：先保留 disk 佔用的號碼
  for (const item of mergedSymbols) {
    if (item.mark.favorite && item.mark.number !== undefined && item.numberFromDisk) {
      if (usedNumbers.has(item.mark.number)) {
        delete item.mark.number;
      } else {
        usedNumbers.add(item.mark.number);
      }
    }
  }
  for (const item of mergedBookmarks) {
    if (item.bookmark.number !== undefined && item.numberFromDisk) {
      if (usedNumbers.has(item.bookmark.number)) {
        delete item.bookmark.number;
      } else {
        usedNumbers.add(item.bookmark.number);
      }
    }
  }
  // 第二輪：再檢查非 disk 來源的號碼，撞號就移除
  for (const item of mergedSymbols) {
    if (item.mark.favorite && item.mark.number !== undefined && !item.numberFromDisk) {
      if (usedNumbers.has(item.mark.number)) {
        delete item.mark.number;
      } else {
        usedNumbers.add(item.mark.number);
      }
    }
  }
  for (const item of mergedBookmarks) {
    if (item.bookmark.number !== undefined && !item.numberFromDisk) {
      if (usedNumbers.has(item.bookmark.number)) {
        delete item.bookmark.number;
      } else {
        usedNumbers.add(item.bookmark.number);
      }
    }
  }

  // 4. tagColors 逐 key 三方比較
  const tagColors = mergeTagColors(base.tagColors, local.tagColors, disk.tagColors);
  const result: StoreData = {
    version: 1,
    symbols: mergedSymbols.map((x) => x.mark),
    bookmarks: mergedBookmarks.map((x) => x.bookmark),
  };
  if (tagColors) {
    result.tagColors = tagColors;
  }

  // 結果與 disk 完全相同時直接回傳 disk（避免不必要的寫檔）
  if (
    result.symbols.length === disk.symbols.length &&
    result.bookmarks.length === (disk.bookmarks ?? []).length &&
    serializeStore(result) === serializeStore(disk)
  ) {
    return disk;
  }
  return result;
}
