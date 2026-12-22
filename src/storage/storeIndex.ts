import { LineBookmark } from '../bookmarks/model';
import type { MarkKey, StoreData, SymbolMark } from './marks';

export function markKeyId(key: MarkKey): string {
  return `${key.file}\u0000${key.kind}\u0000${key.path}`;
}

interface SymbolIndex {
  byFile: ReadonlyMap<string, readonly SymbolMark[]>;
  byKey: ReadonlyMap<string, SymbolMark>;
  favorites: readonly SymbolMark[];
  favoriteFiles: ReadonlySet<string>;
  favoriteDirs: ReadonlySet<string>;
}

function groupByFile<T extends { file: string }>(list: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of list) {
    const group = out.get(item.file);
    if (group) {
      group.push(item);
    } else {
      out.set(item.file, [item]);
    }
  }
  return out;
}

function parentDirs(files: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const file of files) {
    for (let slash = file.lastIndexOf('/'); slash > 0; slash = file.lastIndexOf('/', slash - 1)) {
      const dir = file.slice(0, slash);
      if (out.has(dir)) {
        break;
      }
      out.add(dir);
    }
  }
  return out;
}

function indexSymbols(symbols: readonly SymbolMark[]): SymbolIndex {
  const byKey = new Map<string, SymbolMark>();
  for (const m of symbols) {
    const key = markKeyId(m);
    if (!byKey.has(key)) {
      byKey.set(key, m);
    }
  }
  const favorites = symbols.filter((m) => m.favorite);
  const favoriteFiles = new Set(favorites.map((m) => m.file));
  return { byFile: groupByFile(symbols), byKey, favorites, favoriteFiles, favoriteDirs: parentDirs(favoriteFiles) };
}

export class StoreIndex {
  private symbols: SymbolIndex | undefined;
  private bookmarks: ReadonlyMap<string, readonly LineBookmark[]> | undefined;

  constructor(private readonly data: StoreData) {}

  private get symbolIndex(): SymbolIndex {
    return (this.symbols ??= indexSymbols(this.data.symbols));
  }

  get bookmarksByFile(): ReadonlyMap<string, readonly LineBookmark[]> {
    if (!this.bookmarks) {
      const groups = groupByFile(this.data.bookmarks ?? []);
      for (const list of groups.values()) {
        list.sort((a, b) => a.line - b.line);
      }
      this.bookmarks = groups;
    }
    return this.bookmarks;
  }

  get symbolsByFile(): ReadonlyMap<string, readonly SymbolMark[]> {
    return this.symbolIndex.byFile;
  }

  get symbolByKey(): ReadonlyMap<string, SymbolMark> {
    return this.symbolIndex.byKey;
  }

  get favorites(): readonly SymbolMark[] {
    return this.symbolIndex.favorites;
  }

  get favoriteFiles(): ReadonlySet<string> {
    return this.symbolIndex.favoriteFiles;
  }

  get favoriteDirs(): ReadonlySet<string> {
    return this.symbolIndex.favoriteDirs;
  }
}

const cache = new WeakMap<StoreData, StoreIndex>();

export function getStoreIndex(data: StoreData): StoreIndex {
  let index = cache.get(data);
  if (!index) {
    index = new StoreIndex(data);
    cache.set(data, index);
  }
  return index;
}
