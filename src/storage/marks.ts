import { LineBookmark } from '../bookmarks/model';
import { SymbolKindName } from '../detection/types';
import { stripBom } from '../util/bom';

/**
 * 函式層級的標記：收藏、自訂顯示名稱。
 * 以「檔案（相對路徑）＋名稱路徑＋種類」辨識，不依賴行號。
 */
export interface SymbolMark {
  /** 相對於工作區資料夾、以 / 分隔的路徑。 */
  file: string;
  /** 名稱路徑，例如 `ArticleView.get`、`content.form`。 */
  path: string;
  kind: SymbolKindName;
  favorite?: boolean;
  alias?: string;
  /** 多行備註（Markdown），滑鼠移上去時顯示。 */
  note?: string;
  /** 函式書籤的標籤。 */
  tags?: string[];
  /** 數字快速書籤 1～9。 */
  number?: number;
  /** 書籤顏色（色盤 id）。 */
  color?: string;
  /** 最後已知的名稱所在行（0 起算），找不到函式時的退路。 */
  line?: number;
  addedAt?: string;
}

export interface StoreData {
  version: 1;
  symbols: SymbolMark[];
  /** 行號書籤（M3）。 */
  bookmarks: LineBookmark[];
  /** 標籤顏色：標籤 → 色盤 id。 */
  tagColors?: Record<string, string>;
}

export interface MarkKey {
  file: string;
  path: string;
  kind: SymbolKindName;
}

export function emptyStore(): StoreData {
  return { version: 1, symbols: [], bookmarks: [] };
}

/** 這份資料有沒有任何書籤、函式標記或標籤顏色。 */
export function hasStoreData(data: StoreData | undefined): boolean {
  return !!data && (data.symbols.length > 0 || (data.bookmarks ?? []).length > 0 || Object.keys(data.tagColors ?? {}).length > 0);
}

/**
 * 去除單份資料內重複的號碼（1～9），並避開 `extraUsedNumbers`（例如多資料夾工作區其他資料夾已佔用的號碼）。
 * 依序保留先出現的號碼，衝突的號碼會被移除。
 */
export function dedupeStoreNumbers(data: StoreData, extraUsedNumbers?: Iterable<number>): StoreData {
  const used = new Set<number>(extraUsedNumbers ?? []);
  let changed = false;
  const symbols = data.symbols.map((m) => {
    if (!m.favorite || !m.number) {
      return m;
    }
    if (used.has(m.number)) {
      changed = true;
      const copy = { ...m };
      delete copy.number;
      return copy;
    }
    used.add(m.number);
    return m;
  });
  const bookmarks = (data.bookmarks ?? []).map((b) => {
    if (!b.number) {
      return b;
    }
    if (used.has(b.number)) {
      changed = true;
      const copy = { ...b };
      delete copy.number;
      return copy;
    }
    used.add(b.number);
    return b;
  });
  return changed ? { ...data, symbols, bookmarks } : data;
}

/** 合併標籤清單：保留 base 原有順序在前、補上 extra 裡不重複的標籤；若沒有新增任何標籤則回傳 undefined。 */
function mergeTags(base: readonly string[] | undefined, extra: readonly string[] | undefined): string[] | undefined {
  if (!extra?.length) {
    return undefined;
  }
  const list = [...(base ?? [])];
  let added = false;
  for (const t of extra) {
    if (!list.includes(t)) {
      list.push(t);
      added = true;
    }
  }
  return added ? list : undefined;
}

/** 兩筆行號書籤在分支上是否可能同時顯示（皆為分支專屬且限定不同分支時不會同時顯示）。 */
function coVisibleOnBranch(
  a: Pick<LineBookmark, 'scope' | 'homeBranch'>,
  b: Pick<LineBookmark, 'scope' | 'homeBranch'>,
): boolean {
  const aBranch = a.scope === 'branch' && a.homeBranch ? a.homeBranch : undefined;
  const bBranch = b.scope === 'branch' && b.homeBranch ? b.homeBranch : undefined;
  return !aBranch || !bBranch || aBranch === bBranch;
}

/** 將同一函式的來源欄位補到 target 缺少的欄位上；沒有任何變動時直接回傳原本的 existing。 */
function mergeSymbolMark(existing: SymbolMark, incoming: SymbolMark, usedNumbers: Set<number>): SymbolMark {
  const patch: Partial<SymbolMark> = {};
  let changed = false;

  const willBeFavorite = !!(existing.favorite || incoming.favorite);
  if (!existing.favorite && incoming.favorite) {
    patch.favorite = true;
    if (incoming.addedAt) {
      patch.addedAt = incoming.addedAt;
    }
    changed = true;
  }
  if (!existing.alias && incoming.alias) {
    patch.alias = incoming.alias;
    changed = true;
  }
  if (!existing.note && incoming.note) {
    patch.note = incoming.note;
    changed = true;
  }
  if (existing.line === undefined && incoming.line !== undefined) {
    patch.line = incoming.line;
    changed = true;
  }
  // tags、number、color 只在合併後為函式書籤（favorite）時才有意義
  if (willBeFavorite) {
    if (!existing.color && incoming.color) {
      patch.color = incoming.color;
      changed = true;
    }
    const tags = mergeTags(existing.tags, incoming.tags);
    if (tags) {
      patch.tags = tags;
      changed = true;
    }
    if (!existing.number && incoming.number && !usedNumbers.has(incoming.number)) {
      patch.number = incoming.number;
      usedNumbers.add(incoming.number);
      changed = true;
    }
  }
  return changed ? { ...existing, ...patch } : existing;
}

/** 找出清單中視為「同一筆」的行號書籤索引：優先比對 id，其次比對檔案＋行號＋來源作者＋分支可同時顯示。 */
function findMatchingBookmarkIndex(list: readonly LineBookmark[], incoming: LineBookmark): number {
  const byId = list.findIndex((x) => x.id === incoming.id);
  if (byId !== -1) {
    return byId;
  }
  const incomingAuthor = incoming.source?.author ?? '';
  return list.findIndex(
    (x) =>
      x.file === incoming.file &&
      x.line === incoming.line &&
      (x.source?.author ?? '') === incomingAuthor &&
      coVisibleOnBranch(x, incoming),
  );
}

/** 將同一筆行號書籤的來源欄位補到 target 缺少的欄位上；沒有任何變動時直接回傳原本的 existing。 */
function mergeLineBookmark(existing: LineBookmark, incoming: LineBookmark, usedNumbers: Set<number>): LineBookmark {
  const patch: Partial<LineBookmark> = {};
  let changed = false;

  if (!existing.label && incoming.label) {
    patch.label = incoming.label;
    changed = true;
  }
  if (!existing.note && incoming.note) {
    patch.note = incoming.note;
    changed = true;
  }
  if (!existing.color && incoming.color) {
    patch.color = incoming.color;
    changed = true;
  }
  const tags = mergeTags(existing.tags, incoming.tags);
  if (tags) {
    patch.tags = tags;
    changed = true;
  }
  if (!existing.number && incoming.number && !usedNumbers.has(incoming.number)) {
    patch.number = incoming.number;
    usedNumbers.add(incoming.number);
    changed = true;
  }
  return changed ? { ...existing, ...patch } : existing;
}

/**
 * 合併兩份書籤資料：以 target 為主，同一函式或同一筆行號書籤補上 target 缺少的欄位，其餘項目直接補進。
 * 若號碼（1～9）衝突（包含 `extraUsedNumbers` 指定的其他資料夾已佔用號碼），保留既有的並移除 source 衝突的號碼。
 */
export function mergeStoreData(target: StoreData, source: StoreData, extraUsedNumbers?: Iterable<number>): StoreData {
  const usedNumbers = new Set<number>(extraUsedNumbers ?? []);
  for (const m of target.symbols) {
    if (m.favorite && m.number) {
      usedNumbers.add(m.number);
    }
  }
  for (const b of target.bookmarks ?? []) {
    if (b.number) {
      usedNumbers.add(b.number);
    }
  }

  const symbols = [...target.symbols];
  for (const m of source.symbols) {
    const idx = symbols.findIndex((x) => same(x, m));
    if (idx !== -1) {
      symbols[idx] = mergeSymbolMark(symbols[idx], m, usedNumbers);
      continue;
    }
    const copy: SymbolMark = { ...m };
    if (copy.favorite) {
      if (copy.tags) {
        const deduped = mergeTags(undefined, copy.tags);
        if (deduped) {
          copy.tags = deduped;
        } else {
          delete copy.tags;
        }
      }
      if (copy.number) {
        if (usedNumbers.has(copy.number)) {
          delete copy.number;
        } else {
          usedNumbers.add(copy.number);
        }
      }
    } else {
      // 不是函式書籤時不帶入只在 favorite 下有意義的欄位
      delete copy.addedAt;
      delete copy.tags;
      delete copy.number;
      delete copy.color;
    }
    symbols.push(copy);
  }

  const bookmarks = [...(target.bookmarks ?? [])];
  for (const b of source.bookmarks ?? []) {
    const idx = findMatchingBookmarkIndex(bookmarks, b);
    if (idx !== -1) {
      bookmarks[idx] = mergeLineBookmark(bookmarks[idx], b, usedNumbers);
      continue;
    }
    const copy: LineBookmark = { ...b };
    if (copy.tags) {
      const deduped = mergeTags(undefined, copy.tags);
      if (deduped) {
        copy.tags = deduped;
      } else {
        delete copy.tags;
      }
    }
    if (copy.number) {
      if (usedNumbers.has(copy.number)) {
        delete copy.number;
      } else {
        usedNumbers.add(copy.number);
      }
    }
    bookmarks.push(copy);
  }

  const tagColors = { ...(source.tagColors ?? {}), ...(target.tagColors ?? {}) };
  const out: StoreData = { version: 1, symbols: prune(symbols), bookmarks };
  if (Object.keys(tagColors).length) {
    out.tagColors = tagColors;
  }
  return out;
}

const KINDS = new Set<string>(['function', 'method', 'class', 'block', 'partial', 'macro', 'event', 'request', 'heading', 'reference']);

/** 解析書籤檔；格式不對的項目略過，整份壞掉時回傳 undefined。 */
export function parseStore(text: string): StoreData | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(stripBom(text));
  } catch {
    return undefined;
  }
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }
  const list = (raw as { symbols?: unknown }).symbols;
  const symbols: SymbolMark[] = [];
  if (Array.isArray(list)) {
    for (const item of list) {
      if (!item || typeof item !== 'object') {
        continue;
      }
      const m = item as Record<string, unknown>;
      if (typeof m.file !== 'string' || typeof m.path !== 'string' || typeof m.kind !== 'string' || !KINDS.has(m.kind)) {
        continue;
      }
      const mark: SymbolMark = { file: m.file, path: m.path, kind: m.kind as SymbolKindName };
      if (m.favorite === true) {
        mark.favorite = true;
      }
      if (typeof m.alias === 'string' && m.alias.trim()) {
        mark.alias = m.alias;
      }
      if (typeof m.note === 'string' && m.note.trim()) {
        mark.note = m.note;
      }
      if (Array.isArray(m.tags)) {
        const tags = m.tags.filter((t): t is string => typeof t === 'string' && !!t.trim());
        if (tags.length) {
          mark.tags = tags;
        }
      }
      if (validNumber(m.number)) {
        mark.number = m.number;
      }
      if (typeof m.color === 'string' && m.color) {
        mark.color = m.color;
      }
      if (typeof m.line === 'number' && m.line >= 0) {
        mark.line = Math.floor(m.line);
      }
      if (typeof m.addedAt === 'string' && m.addedAt.trim()) {
        mark.addedAt = m.addedAt;
      }
      symbols.push(mark);
    }
  }
  const out: StoreData = { version: 1, symbols: prune(symbols), bookmarks: parseBookmarks((raw as { bookmarks?: unknown }).bookmarks) };
  const tc = parseTagColors((raw as { tagColors?: unknown }).tagColors);
  if (tc) {
    out.tagColors = tc;
  }
  return out;
}

function sanitizeImportFilePath(file: string): string | undefined {
  const normalized = file.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.split('/').includes('..')) {
    return undefined;
  }
  return normalized;
}

/**
 * 判斷並解析套件自己的書籤檔格式（`.vscode/function-bookmarks.json`），供「匯入書籤」使用。
 * 比 `parseStore` 嚴格：要求頂層有 `version: 1` 且包含 `symbols` 或 `bookmarks` 陣列，
 * 避免把任意 JSON（如 `package.json`、`{}` 或 alefragnani 格式）誤認成書籤檔；同時過濾含 `..` 的路徑。
 */
export function parseStoreFileImport(text: string): StoreData | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(stripBom(text));
  } catch {
    return undefined;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const o = raw as Record<string, unknown>;
  if (o.version !== 1 || typeof o.format === 'string') {
    return undefined;
  }
  const hasSymbols = Array.isArray(o.symbols);
  const hasBookmarks = Array.isArray(o.bookmarks);
  if (!hasSymbols && !hasBookmarks) {
    return undefined;
  }
  if (o.symbols !== undefined && !hasSymbols) {
    return undefined;
  }
  if (o.bookmarks !== undefined && !hasBookmarks) {
    return undefined;
  }
  if (o.tagColors !== undefined && (!o.tagColors || typeof o.tagColors !== 'object' || Array.isArray(o.tagColors))) {
    return undefined;
  }
  const parsed = parseStore(text);
  if (!parsed) {
    return undefined;
  }
  const symbols: SymbolMark[] = [];
  for (const m of parsed.symbols) {
    const file = sanitizeImportFilePath(m.file);
    if (file) {
      symbols.push(file === m.file ? m : { ...m, file });
    }
  }
  const bookmarks: LineBookmark[] = [];
  for (const b of parsed.bookmarks) {
    const file = sanitizeImportFilePath(b.file);
    if (file) {
      bookmarks.push(file === b.file ? b : { ...b, file });
    }
  }
  const out: StoreData = { version: 1, symbols, bookmarks };
  if (parsed.tagColors) {
    out.tagColors = parsed.tagColors;
  }
  return out;
}

/** 是不是合格的書籤號碼（1～9 的整數）。 */
export function validNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 9;
}

function parseTagColors(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [tag, color] of Object.entries(v as Record<string, unknown>)) {
    if (tag && typeof color === 'string' && color) {
      out[tag] = color;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/** 輸出時依檔案、路徑排序，讓檔案內容穩定、好比對。 */
export function serializeStore(data: StoreData): string {
  const symbols = [...prune(data.symbols)]
    .sort((a, b) => a.file.localeCompare(b.file) || a.path.localeCompare(b.path) || a.kind.localeCompare(b.kind))
    .map((m) => {
      // 固定欄位順序，避免同樣的資料輸出成不同的檔案內容
      const o: SymbolMark = { file: m.file, path: m.path, kind: m.kind };
      if (m.favorite) {
        o.favorite = true;
      }
      if (m.alias) {
        o.alias = m.alias;
      }
      if (m.note) {
        o.note = m.note;
      }
      if (m.tags?.length) {
        o.tags = m.tags;
      }
      if (m.number) {
        o.number = m.number;
      }
      if (m.color) {
        o.color = m.color;
      }
      if (m.line !== undefined) {
        o.line = m.line;
      }
      if (m.addedAt) {
        o.addedAt = m.addedAt;
      }
      return o;
    });
  const bookmarks = serializeBookmarks(data.bookmarks ?? []);
  const out: Record<string, unknown> = bookmarks.length ? { version: 1, symbols, bookmarks } : { version: 1, symbols };
  const tagColors = Object.entries(data.tagColors ?? {}).sort(([a], [b]) => a.localeCompare(b));
  if (tagColors.length) {
    out.tagColors = Object.fromEntries(tagColors);
  }
  return `${JSON.stringify(out, null, 2)}\n`;
}

function same(m: MarkKey, k: MarkKey): boolean {
  return m.file === k.file && m.path === k.path && m.kind === k.kind;
}

/** 沒有收藏、自訂名稱、備註的項目不必保存。 */
function prune(list: SymbolMark[]): SymbolMark[] {
  return list.filter((m) => m.favorite || m.alias || m.note);
}

export function findMark(data: StoreData, key: MarkKey): SymbolMark | undefined {
  return data.symbols.find((m) => same(m, key));
}

function upsert(data: StoreData, key: MarkKey, patch: (m: SymbolMark) => SymbolMark): StoreData {
  const existing = findMark(data, key);
  const next = patch(existing ? { ...existing } : { ...key });
  const others = data.symbols.filter((m) => !same(m, key));
  return { ...data, symbols: prune([...others, next]) };
}

export function setFavorite(data: StoreData, key: MarkKey, favorite: boolean, line?: number, now = new Date()): StoreData {
  return upsert(data, key, (m) => {
    if (favorite) {
      if (!m.favorite) {
        m.favorite = true;
        m.addedAt = now.toISOString();
      }
    } else {
      // 取消書籤時標籤、號碼、顏色一併移除（自訂名稱與備註保留）
      delete m.favorite;
      delete m.addedAt;
      delete m.tags;
      delete m.number;
      delete m.color;
    }
    if (line !== undefined) {
      m.line = line;
    }
    return m;
  });
}

/** 設定自訂顯示名稱；空白或與原名相同視為清除。 */
export function setAlias(data: StoreData, key: MarkKey, alias: string | undefined, originalName: string, line?: number): StoreData {
  const value = alias?.trim();
  return upsert(data, key, (m) => {
    if (value && value !== originalName) {
      m.alias = value;
    } else {
      delete m.alias;
    }
    if (line !== undefined) {
      m.line = line;
    }
    return m;
  });
}

/** 設定函式書籤的標籤；空陣列即清除。 */
export function setTags(data: StoreData, key: MarkKey, tags: string[]): StoreData {
  return upsert(data, key, (m) => {
    if (tags.length) {
      m.tags = tags;
    } else {
      delete m.tags;
    }
    return m;
  });
}

/** 取消某個檔案（或全部檔案）的函式書籤；自訂名稱與備註保留。 */
export function unfavoriteFiles(data: StoreData, file?: string, only?: (m: SymbolMark) => boolean): StoreData {
  let changed = false;
  const symbols = data.symbols.map((m) => {
    if (!m.favorite || (file !== undefined && m.file !== file) || (only && !only(m))) {
      return m;
    }
    changed = true;
    const next = { ...m };
    delete next.favorite;
    delete next.addedAt;
    delete next.tags;
    delete next.number;
    delete next.color;
    return next;
  });
  return changed ? { ...data, symbols: prune(symbols) } : data;
}

/** 設定函式書籤的號碼與顏色（null 表示清除；undefined 表示不變）。 */
export function setSymbolExtras(data: StoreData, key: MarkKey, patch: { number?: number | null; color?: string | null }): StoreData {
  return upsert(data, key, (m) => {
    if (patch.number === null) {
      delete m.number;
    } else if (patch.number !== undefined) {
      m.number = patch.number;
    }
    if (patch.color === null) {
      delete m.color;
    } else if (patch.color !== undefined) {
      m.color = patch.color;
    }
    return m;
  });
}

/** 從這份資料拿掉某個號碼（交給別的書籤之前先清掉）；`except` 是要保留號碼的那個書籤。 */
export function clearNumber(data: StoreData, n: number, except?: { bookmarkId?: string; key?: MarkKey }): StoreData {
  let changed = false;
  const symbols = data.symbols.map((m) => {
    if (m.number !== n || (except?.key && same(m, except.key))) {
      return m;
    }
    changed = true;
    const next = { ...m };
    delete next.number;
    return next;
  });
  const bookmarks = (data.bookmarks ?? []).map((b) => {
    if (b.number !== n || b.id === except?.bookmarkId) {
      return b;
    }
    changed = true;
    const next = { ...b };
    delete next.number;
    return next;
  });
  return changed ? { ...data, symbols, bookmarks } : data;
}

/** 設定標籤顏色；color 為 undefined 表示清除。 */
export function setTagColor(data: StoreData, tag: string, color: string | undefined): StoreData {
  const next = { ...(data.tagColors ?? {}) };
  if (color) {
    next[tag] = color;
  } else {
    delete next[tag];
  }
  if (JSON.stringify(next) === JSON.stringify(data.tagColors ?? {})) {
    return data;
  }
  const out: StoreData = { ...data, tagColors: next };
  if (!Object.keys(next).length) {
    delete out.tagColors;
  }
  return out;
}

/** 設定備註；去掉頭尾空白後是空的就清除。保留內部的換行與縮排。 */
export function setNote(data: StoreData, key: MarkKey, note: string | undefined, line?: number): StoreData {
  const value = note?.replace(/\r\n/g, '\n').replace(/^\s*\n/, '').trimEnd();
  return upsert(data, key, (m) => {
    if (value && value.trim()) {
      m.note = value;
    } else {
      delete m.note;
    }
    if (line !== undefined) {
      m.line = line;
    }
    return m;
  });
}

/** 更新最後已知行號；沒有變化時回傳原物件，方便判斷是否需要存檔。 */
export function updateLine(data: StoreData, key: MarkKey, line: number): StoreData {
  const m = findMark(data, key);
  if (!m || m.line === line) {
    return data;
  }
  return upsert(data, key, (x) => ({ ...x, line }));
}

/** 檔案或資料夾改名：`old` 可以是檔案，也可以是資料夾（底下的檔案一起更新）。 */
export function renamePath(data: StoreData, oldRel: string, newRel: string): StoreData {
  let changed = false;
  const symbols = data.symbols.map((m) => {
    if (m.file === oldRel) {
      changed = true;
      return { ...m, file: newRel };
    }
    if (m.file.startsWith(`${oldRel}/`)) {
      changed = true;
      return { ...m, file: newRel + m.file.slice(oldRel.length) };
    }
    return m;
  });
  let bmChanged = false;
  const bookmarks = (data.bookmarks ?? []).map((b) => {
    if (b.file === oldRel) {
      bmChanged = true;
      return { ...b, file: newRel };
    }
    if (b.file.startsWith(`${oldRel}/`)) {
      bmChanged = true;
      return { ...b, file: newRel + b.file.slice(oldRel.length) };
    }
    return b;
  });
  return changed || bmChanged ? { ...data, symbols, bookmarks } : data;
}

export function favorites(data: StoreData): SymbolMark[] {
  return data.symbols.filter((m) => m.favorite);
}

// ---------------- 行號書籤 ----------------

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

function parsePositions(v: unknown): LineBookmark['positions'] {
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    return undefined;
  }
  const out: NonNullable<LineBookmark['positions']> = {};
  for (const [branch, p] of Object.entries(v as Record<string, unknown>)) {
    const pos = p as Record<string, unknown> | undefined;
    if (!branch || !pos || typeof pos.line !== 'number' || pos.line < 0) {
      continue;
    }
    out[branch] = { line: Math.floor(pos.line) };
    if (pos.status === 'lost' || pos.status === 'notOnBranch') {
      out[branch].status = pos.status;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

function parseBookmarks(list: unknown): LineBookmark[] {
  const out: LineBookmark[] = [];
  if (!Array.isArray(list)) {
    return out;
  }
  for (const item of list) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const b = item as Record<string, unknown>;
    if (typeof b.id !== 'string' || typeof b.file !== 'string' || typeof b.line !== 'number' || b.line < 0) {
      continue;
    }
    const bm: LineBookmark = { id: b.id, file: b.file, line: Math.floor(b.line) };
    if (typeof b.label === 'string' && b.label.trim()) {
      bm.label = b.label;
    }
    const tags = strings(b.tags).filter((t) => t.trim());
    if (tags.length) {
      bm.tags = tags;
    }
    if (typeof b.note === 'string' && b.note.trim()) {
      bm.note = b.note;
    }
    const a = b.anchor as Record<string, unknown> | undefined;
    if (a && typeof a === 'object' && typeof a.text === 'string') {
      bm.anchor = {
        text: a.text,
        before: strings(a.before),
        after: strings(a.after),
        symbolPath: typeof a.symbolPath === 'string' ? a.symbolPath : undefined,
        symbolOffset: typeof a.symbolOffset === 'number' ? a.symbolOffset : undefined,
      };
    }
    if (b.status === 'lost' || b.status === 'notOnBranch') {
      bm.status = b.status;
    }
    const positions = parsePositions(b.positions);
    if (positions) {
      bm.positions = positions;
    }
    if (b.scope === 'branch' && typeof b.homeBranch === 'string' && b.homeBranch) {
      bm.scope = 'branch';
      bm.homeBranch = b.homeBranch;
    }
    const src = b.source as Record<string, unknown> | undefined;
    if (src && typeof src === 'object' && typeof src.author === 'string' && src.author.trim()) {
      bm.source = {
        author: src.author.trim(),
        importId: typeof src.importId === 'string' ? src.importId : '',
        originalId: typeof src.originalId === 'string' ? src.originalId : '',
        importedAt: typeof src.importedAt === 'string' ? src.importedAt : '',
      };
    }
    const sym = b.symbol as Record<string, unknown> | undefined;
    if (sym && typeof sym === 'object' && typeof sym.path === 'string' && typeof sym.kind === 'string') {
      bm.symbol = { path: sym.path, kind: sym.kind };
    }
    if (validNumber(b.number)) {
      bm.number = b.number;
    }
    if (typeof b.color === 'string' && b.color) {
      bm.color = b.color;
    }
    if (typeof b.createdAt === 'string' && b.createdAt.trim()) {
      bm.createdAt = b.createdAt;
    }
    out.push(bm);
  }
  return out;
}

function serializeBookmarks(list: LineBookmark[]): LineBookmark[] {
  return [...list]
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.id.localeCompare(b.id))
    .map((b) => {
      const o: LineBookmark = { id: b.id, file: b.file, line: b.line };
      if (b.label) {
        o.label = b.label;
      }
      if (b.tags?.length) {
        o.tags = b.tags;
      }
      if (b.note) {
        o.note = b.note;
      }
      if (b.status === 'lost' || b.status === 'notOnBranch') {
        o.status = b.status;
      }
      if (b.scope === 'branch' && b.homeBranch) {
        o.scope = 'branch';
        o.homeBranch = b.homeBranch;
      }
      if (b.source) {
        o.source = { ...b.source };
      }
      if (b.symbol) {
        o.symbol = { ...b.symbol };
      }
      if (b.number) {
        o.number = b.number;
      }
      if (b.color) {
        o.color = b.color;
      }
      if (b.positions && Object.keys(b.positions).length) {
        o.positions = Object.fromEntries(Object.entries(b.positions).sort(([x], [y]) => x.localeCompare(y)));
      }
      if (b.anchor) {
        const a: LineBookmark['anchor'] = { text: b.anchor.text, before: b.anchor.before, after: b.anchor.after };
        if (b.anchor.symbolPath !== undefined) {
          a.symbolPath = b.anchor.symbolPath;
          a.symbolOffset = b.anchor.symbolOffset;
        }
        o.anchor = a;
      }
      if (b.createdAt) {
        o.createdAt = b.createdAt;
      }
      return o;
    });
}

export function findBookmark(data: StoreData, id: string): LineBookmark | undefined {
  return (data.bookmarks ?? []).find((b) => b.id === id);
}

export function addBookmark(data: StoreData, bookmark: LineBookmark): StoreData {
  return { ...data, bookmarks: [...(data.bookmarks ?? []), bookmark] };
}

export function removeBookmarks(data: StoreData, ids: string[]): StoreData {
  const set = new Set(ids);
  const bookmarks = (data.bookmarks ?? []).filter((b) => !set.has(b.id));
  return bookmarks.length === (data.bookmarks ?? []).length ? data : { ...data, bookmarks };
}

/** 修改一個書籤；patch 回傳 undefined 表示刪除。沒有變化時回傳原物件。 */
export function updateBookmark(
  data: StoreData,
  id: string,
  patch: (b: LineBookmark) => LineBookmark | undefined,
): StoreData {
  let changed = false;
  const bookmarks: LineBookmark[] = [];
  for (const b of data.bookmarks ?? []) {
    if (b.id !== id) {
      bookmarks.push(b);
      continue;
    }
    const next = patch({ ...b });
    if (!next) {
      changed = true;
      continue;
    }
    if (JSON.stringify(next) !== JSON.stringify(b)) {
      changed = true;
    }
    bookmarks.push(next);
  }
  return changed ? { ...data, bookmarks } : data;
}

/** 一次修改同一個檔案的所有書籤（編輯時平移行號用）。 */
export function updateBookmarksInFile(
  data: StoreData,
  file: string,
  patch: (b: LineBookmark) => LineBookmark | undefined,
): StoreData {
  let changed = false;
  const bookmarks: LineBookmark[] = [];
  for (const b of data.bookmarks ?? []) {
    if (b.file !== file) {
      bookmarks.push(b);
      continue;
    }
    const next = patch({ ...b });
    if (!next) {
      changed = true;
      continue;
    }
    if (
      next.line !== b.line ||
      next.status !== b.status ||
      next.scope !== b.scope ||
      next.homeBranch !== b.homeBranch ||
      JSON.stringify(next.anchor) !== JSON.stringify(b.anchor) ||
      JSON.stringify(next.positions) !== JSON.stringify(b.positions)
    ) {
      changed = true;
    }
    bookmarks.push(next);
  }
  return changed ? { ...data, bookmarks } : data;
}

/** 書籤組：沒有選組時一律顯示；選了組時只顯示標籤裡有這個組名的書籤。 */
export function inBookmarkSet(tags: readonly string[] | undefined, set: string | undefined): boolean {
  return !set || (tags ?? []).includes(set);
}

/** 加上一個標籤（已經有就原樣回傳）。 */
export function withTag(tags: readonly string[] | undefined, tag: string): string[] {
  const list = [...(tags ?? [])];
  return list.includes(tag) ? list : [...list, tag];
}

/**
 * 選了書籤組時，這次修改「新建立」的書籤（新的行號書籤、剛加入的函式書籤）自動加上組名標籤，直接進這組。
 * 原本就有的書籤不動。沒有變化時回傳 `after` 本身。
 */
export function joinNewToSet(before: StoreData, after: StoreData, set: string | undefined): StoreData {
  if (!set || after === before) {
    return after;
  }
  const oldIds = new Set((before.bookmarks ?? []).map((b) => b.id));
  let changed = false;
  const bookmarks = (after.bookmarks ?? []).map((b) => {
    if (oldIds.has(b.id) || (b.tags ?? []).includes(set)) {
      return b;
    }
    changed = true;
    return { ...b, tags: withTag(b.tags, set) };
  });
  const symbols = after.symbols.map((m) => {
    if (!m.favorite || findMark(before, m)?.favorite || (m.tags ?? []).includes(set)) {
      return m;
    }
    changed = true;
    return { ...m, tags: withTag(m.tags, set) };
  });
  return changed ? { ...after, bookmarks, symbols } : after;
}
