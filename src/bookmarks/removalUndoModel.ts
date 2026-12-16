import { addBookmark, findBookmark, findMark, MarkKey, StoreData, SymbolMark } from '../storage/marks';
import { LineBookmark } from './model';
import { lineBookmarkTitle, symbolBookmarkTitle } from './sort';

export interface RemovedFolderSnapshot {
  folderKey: string;
  bookmarks: LineBookmark[];
  symbols: SymbolMark[];
}

export interface RemovalBatch {
  id: number;
  folders: RemovedFolderSnapshot[];
  restored: boolean;
}

export interface RestoreOptions {
  occupiedLines: ReadonlyMap<string, ReadonlySet<number>>;
  symbolLines?: ReadonlyMap<string, number>;
  usedNumbers: Set<number>;
  isVisible?: (b: LineBookmark) => boolean;
}

export interface RestoreFolderResult {
  data: StoreData;
  restored: number;
  skipped: number;
  numbersDropped: number;
}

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

export function snapshotBookmarks(data: StoreData, ids: readonly string[]): LineBookmark[] {
  return ids.flatMap((id) => {
    const b = findBookmark(data, id);
    return b ? [cloneLineBookmark(b)] : [];
  });
}

export function removedFavorites(before: StoreData, after: StoreData): SymbolMark[] {
  if (before.symbols === after.symbols) {
    return [];
  }
  return before.symbols.filter((m) => m.favorite && !findMark(after, m)?.favorite).map(cloneSymbolMark);
}

export function symbolLineKey(key: MarkKey): string {
  return `${key.file}\u0000${key.path}\u0000${key.kind}`;
}

export function batchTotalCount(
  folders: readonly { bookmarks: readonly LineBookmark[]; symbols: readonly SymbolMark[] }[],
): number {
  let total = 0;
  for (const f of folders) {
    total += f.bookmarks.length + f.symbols.length;
  }
  return total;
}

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

export function restoreBookmarksInStore(
  data: StoreData,
  snapshot: { bookmarks: readonly LineBookmark[]; symbols: readonly SymbolMark[] },
  options: RestoreOptions,
): RestoreFolderResult {
  let next = data;
  let restored = 0;
  let skipped = 0;
  let numbersDropped = 0;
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

  markRestored(id: number): RemovalBatch | undefined {
    const batch = this.get(id);
    if (!batch || batch.restored) {
      return undefined;
    }
    batch.restored = true;
    return batch;
  }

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
