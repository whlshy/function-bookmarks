/** 側邊欄樹狀檢視的比對與指紋計算（純函式，不依賴 vscode），用來避免內容未變時重繪整棵樹。 */
import { LineBookmark } from '../bookmarks/model';
import { FileBookmarkSort } from '../bookmarks/sort';
import { DetectedSymbol } from '../detection/types';
import { inBookmarkSet, SymbolMark } from '../storage/marks';
import { FavoriteStatus } from '../core/resolve';

export interface OverrideLike {
  uriKey: string;
  label: string;
  nameLine: number;
  nameStartCol: number;
  nameEndCol: number;
}

export interface SymbolNodeLike {
  id: string;
  symbol: DetectedSymbol;
  override?: OverrideLike;
  children: SymbolNodeLike[];
}

export interface ResolvedFavoriteLike {
  uriKey: string;
  status: FavoriteStatus;
  mark: SymbolMark;
  symbol?: Pick<DetectedSymbol, 'nameLine'>;
}

export interface BookmarkSignatureItem {
  kind: 'line' | 'symbol';
  uriKey: string;
  line?: number;
  bookmark?: LineBookmark;
  favorite?: ResolvedFavoriteLike;
}

export interface BookmarksSignatureInput {
  grouping: 'file' | 'tag' | 'source';
  hideNotOnBranch: boolean;
  /** 解析後的搜尋條件指紋（只含實際會影響篩選與名稱標亮的詞條；空白、單獨 #／@ 等效為空）。 */
  queryKey: string;
  activeSet?: string;
  workspaceFolders: { uriKey: string; name: string }[];
  shownCount: number;
  tagColors: ReadonlyMap<string, string>;
  fileSortOf: (uriKey: string) => FileBookmarkSort;
  matchedItems: BookmarkSignatureItem[];
}

function sameStringArray(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  const al = a?.length ?? 0;
  const bl = b?.length ?? 0;
  if (al !== bl) {
    return false;
  }
  for (let i = 0; i < al; i++) {
    if (a![i] !== b![i]) {
      return false;
    }
  }
  return true;
}

function sameOverride(a: OverrideLike | undefined, b: OverrideLike | undefined): boolean {
  if (a === b) {
    return true;
  }
  if (!a || !b) {
    return false;
  }
  return (
    a.uriKey === b.uriKey &&
    a.label === b.label &&
    a.nameLine === b.nameLine &&
    a.nameStartCol === b.nameStartCol &&
    a.nameEndCol === b.nameEndCol
  );
}

/**
 * 比對兩棵「目前檔案」的符號樹在側邊欄呈現與點擊指令上是否完全相同。
 * 刻意忽略 startLine／endLine／startOffset／endOffset（這些不顯示在樹上，會就地同步給游標跟隨使用）。
 */
export function sameSymbolDisplayTree(a: readonly SymbolNodeLike[], b: readonly SymbolNodeLike[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.id !== y.id ||
      x.symbol.name !== y.symbol.name ||
      x.symbol.kind !== y.symbol.kind ||
      x.symbol.path !== y.symbol.path ||
      x.symbol.ruleId !== y.symbol.ruleId ||
      x.symbol.nameLine !== y.symbol.nameLine ||
      x.symbol.nameStartCol !== y.symbol.nameStartCol ||
      x.symbol.nameEndCol !== y.symbol.nameEndCol ||
      x.symbol.target !== y.symbol.target ||
      !sameOverride(x.override, y.override) ||
      !sameSymbolDisplayTree(x.children, y.children)
    ) {
      return false;
    }
  }
  return true;
}

function favoriteKey(f: ResolvedFavoriteLike): string {
  return `${f.uriKey}::${f.mark.kind}:${f.mark.path}`;
}

/**
 * 比對兩份已解析的函式書籤清單在畫面顯示上是否相同（不計順序）。
 * `updateLine` 把最新行號寫回 store 時會因 upsert 改變陣列順序，但有效行號與顯示欄位不變，不應重繪。
 */
export function sameResolvedFavoriteList(
  a: readonly ResolvedFavoriteLike[],
  b: readonly ResolvedFavoriteLike[],
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const byKey = new Map<string, ResolvedFavoriteLike>();
  for (const item of a) {
    byKey.set(favoriteKey(item), item);
  }
  if (byKey.size !== b.length) {
    return false;
  }
  for (const y of b) {
    const x = byKey.get(favoriteKey(y));
    if (!x) {
      return false;
    }
    const lineX = x.symbol?.nameLine ?? x.mark.line;
    const lineY = y.symbol?.nameLine ?? y.mark.line;
    if (
      x.status !== y.status ||
      lineX !== lineY ||
      x.mark.file !== y.mark.file ||
      x.mark.favorite !== y.mark.favorite ||
      x.mark.alias !== y.mark.alias ||
      x.mark.note !== y.mark.note ||
      x.mark.number !== y.mark.number ||
      x.mark.color !== y.mark.color ||
      x.mark.addedAt !== y.mark.addedAt ||
      !sameStringArray(x.mark.tags, y.mark.tags)
    ) {
      return false;
    }
  }
  return true;
}

function symbolDisplayEntry(m: SymbolMark, activeSet: string | undefined): string {
  const fav = !!m.favorite && inBookmarkSet(m.tags, activeSet);
  return `${fav ? '1' : '0'}\0${m.alias ?? ''}\0${m.note ?? ''}\0${fav ? (m.addedAt ?? '') : ''}`;
}

/**
 * 判斷兩份 SymbolMark 清單在「目前檔案／整個專案」的函式節點顯示上是否有變（不計順序）。
 * 只看 favorite（含書籤組判斷）、alias、note、addedAt；忽略純行號更新（line）、號碼與顏色。
 */
export function symbolMarksDisplayChanged(
  before: readonly SymbolMark[],
  after: readonly SymbolMark[],
  activeSet: string | undefined,
): boolean {
  const toMap = (list: readonly SymbolMark[]) => {
    const map = new Map<string, string>();
    for (const m of list) {
      map.set(`${m.file}\0${m.kind}\0${m.path}`, symbolDisplayEntry(m, activeSet));
    }
    return map;
  };
  const prev = toMap(before);
  const next = toMap(after);
  if (prev.size !== next.size) {
    return true;
  }
  for (const [k, v] of next) {
    if (prev.get(k) !== v) {
      return true;
    }
  }
  return false;
}

/** 計算「書籤」區目前所有呈現資料的指紋，用來判斷是否真的需要重建書籤區。 */
export function computeBookmarksSignature(input: BookmarksSignatureInput): string {
  const parts: string[] = [
    input.grouping,
    input.hideNotOnBranch ? '1' : '0',
    input.queryKey,
    input.activeSet ?? '',
    String(input.shownCount),
    input.workspaceFolders.map((f) => `${f.uriKey}=${f.name}`).join('\x1e'),
    [...input.tagColors.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\x1e'),
  ];
  if (input.grouping === 'file') {
    const fileKeys = [...new Set(input.matchedItems.map((i) => i.uriKey))].sort();
    parts.push(fileKeys.map((k) => `${k}=${input.fileSortOf(k)}`).join('\x1e'));
  }
  const itemEntries: string[] = [];
  for (const item of input.matchedItems) {
    if (item.kind === 'line' && item.bookmark) {
      const b = item.bookmark;
      itemEntries.push(
        [
          'L',
          item.uriKey,
          b.id,
          b.file,
          String(item.line ?? b.line), // 側邊欄顯示的是換算後的行號（分支各自的位置），不是存檔裡的 b.line
          b.label ?? '',
          (b.tags ?? []).join(','),
          b.note ?? '',
          b.status ?? '',
          b.scope ?? '',
          b.homeBranch ?? '',
          b.source ? `${b.source.author}\x1f${b.source.importedAt}` : '',
          b.symbol ? `${b.symbol.kind}:${b.symbol.path}` : '',
          b.number !== undefined ? String(b.number) : '',
          b.color ?? '',
          b.createdAt ?? '',
          b.anchor?.text ?? '',
          b.anchor?.symbolPath ?? '',
        ].join('\x1f'),
      );
    } else if (item.kind === 'symbol' && item.favorite) {
      const f = item.favorite;
      const m = f.mark;
      const line = f.symbol?.nameLine ?? m.line;
      itemEntries.push(
        [
          'F',
          item.uriKey,
          f.status,
          line !== undefined ? String(line) : '',
          m.file,
          m.path,
          m.kind,
          m.alias ?? '',
          m.note ?? '',
          (m.tags ?? []).join(','),
          m.number !== undefined ? String(m.number) : '',
          m.color ?? '',
          m.addedAt ?? '',
        ].join('\x1f'),
      );
    }
  }
  itemEntries.sort();
  parts.push(...itemEntries);
  return parts.join('\x1d');
}
