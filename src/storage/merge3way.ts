import { BookmarkAnchor, BranchPosition, LineBookmark } from '../bookmarks/model';
import { MarkKey, serializeStore, StoreData, SymbolMark } from './marks';
import { canBecome, isNamed } from './reconcile';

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

interface Changed {
  key: string;
  mark: SymbolMark;
  meta: Record<string, unknown>;
}

function lastName({ path }: SymbolMark): string {
  return path.slice(path.lastIndexOf('.') + 1);
}

function hasSameMeta(removed: Changed, added: Changed): boolean {
  return deepEqual(removed.meta, added.meta);
}

function hasSameName(removed: Changed, added: Changed): boolean {
  const { addedAt } = removed.mark;
  return isNamed(removed.mark.path, lastName(added.mark)) && (hasSameMeta(removed, added) || (addedAt !== undefined && addedAt === added.mark.addedAt));
}

function detectLocalSymbolRenames(
  baseMap: ReadonlyMap<string, SymbolMark>,
  localMap: ReadonlyMap<string, SymbolMark>,
  diskMap: ReadonlyMap<string, SymbolMark>,
): Map<string, string> {
  const removedInLocal: Changed[] = [];
  for (const [k, m] of baseMap) {
    if (!localMap.has(k)) {
      removedInLocal.push({ key: k, mark: m, meta: symbolMetaOf(m) });
    }
  }
  const addedInLocal: Changed[] = [];
  for (const [k, m] of localMap) {
    if (!baseMap.has(k) && !diskMap.has(k)) {
      addedInLocal.push({ key: k, mark: m, meta: symbolMetaOf(m) });
    }
  }
  if (!removedInLocal.length || !addedInLocal.length) {
    return new Map();
  }

  const pairs = new Map<string, string>();
  for (const isSame of [hasSameName, hasSameMeta]) {
    const taken = new Set(pairs.values());
    const claims = new Map<string, string[]>();
    for (const r of removedInLocal) {
      const [found, ...others] = pairs.has(r.key)
        ? []
        : addedInLocal.filter((a) => !taken.has(a.key) && r.mark.file === a.mark.file && canBecome(r.mark, { name: lastName(a.mark), kind: a.mark.kind }) && isSame(r, a));
      if (found && !others.length) {
        claims.set(found.key, [...(claims.get(found.key) ?? []), r.key]);
      }
    }
    for (const [newKey, [oldKey, ...rivals]] of claims) {
      if (!rivals.length) {
        pairs.set(oldKey, newKey);
      }
    }
  }
  return pairs;
}

function mergeSymbolMark(
  base: SymbolMark,
  local: SymbolMark,
  disk: SymbolMark,
): { mark: SymbolMark; numberFromDisk: boolean } {
  const path = pickThreeWay(base.path, local.path, disk.path);
  const out: SymbolMark = { file: disk.file, path, kind: pickThreeWay(base.kind, local.kind, disk.kind) };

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

export function mergeThreeWay(base: StoreData, local: StoreData, disk: StoreData): StoreData {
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
      if (d) {
        const copy = cloneBookmark(d);
        mergedBookmarks.push({ bookmark: copy, numberFromDisk: copy.number !== undefined });
      } else if (l) {
        mergedBookmarks.push({ bookmark: cloneBookmark(l), numberFromDisk: false });
      }
      continue;
    }
    if (!d) {
      continue;
    }
    if (!l) {
      if (!bookmarkEqual(d, b)) {
        const copy = cloneBookmark(d);
        mergedBookmarks.push({ bookmark: copy, numberFromDisk: copy.number !== undefined });
      }
      continue;
    }
    mergedBookmarks.push(mergeLineBookmark(b, l, d));
  }

  const baseSym = new Map(base.symbols.map((m) => [symbolKey(m), m]));
  const localSym = new Map(local.symbols.map((m) => [symbolKey(m), m]));
  const diskSym = new Map(disk.symbols.map((m) => [symbolKey(m), m]));

  const renames = detectLocalSymbolRenames(baseSym, localSym, diskSym);
  const renamedNewKeys = new Set(renames.values());
  const mergedSymbols: { mark: SymbolMark; numberFromDisk: boolean }[] = [];

  for (const [oldK, newK] of renames) {
    const b = baseSym.get(oldK)!;
    const l = localSym.get(newK)!;
    const d = diskSym.get(oldK);
    if (!d) {
      continue;
    }
    const merged = mergeSymbolMark(b, l, d);
    if (isNonEmptySymbol(merged.mark)) {
      mergedSymbols.push(merged);
    }
  }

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
      continue;
    } else if (!l) {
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

  const usedNumbers = new Set<number>();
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

  const tagColors = mergeTagColors(base.tagColors, local.tagColors, disk.tagColors);
  const result: StoreData = {
    version: 1,
    symbols: mergedSymbols.map((x) => x.mark),
    bookmarks: mergedBookmarks.map((x) => x.bookmark),
  };
  if (tagColors) {
    result.tagColors = tagColors;
  }

  if (
    result.symbols.length === disk.symbols.length &&
    result.bookmarks.length === (disk.bookmarks ?? []).length &&
    serializeStore(result) === serializeStore(disk)
  ) {
    return disk;
  }
  return result;
}
