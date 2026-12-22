import { DetectedSymbol } from '../detection/types';
import { collectSymbolKeys, flatten, KnownFunctions, RENAME_LINE_WINDOW, symbolKey } from './reconcile';

const STATE_KEY = 'symbolHistory:v1';
const DEFAULT_MAX_FILES = 500;
const DEFAULT_MAX_TOTAL_ENTRIES = 50000;
const DEFAULT_PERSIST_DELAY_MS = 2000;
const MAX_REMOVED = 50;

interface FunctionShape {
  line: number;
  lines: number;
  length: number;
}

interface HistoryEntry {
  list: string[];
  set: ReadonlySet<string>;
  shapes: ReadonlyMap<string, FunctionShape>;
  removed: Map<string, FunctionShape>;
}

function shapeOf(s: DetectedSymbol): FunctionShape {
  return { line: s.nameLine, lines: s.endLine - s.startLine, length: s.endOffset - s.startOffset - s.name.length };
}

function sameBody(a: FunctionShape | undefined, b: FunctionShape): boolean {
  return a !== undefined && a.lines === b.lines && a.length === b.length;
}

function shapesOf(symbols: readonly DetectedSymbol[]): Map<string, FunctionShape> {
  const out = new Map<string, FunctionShape>();
  for (const s of flatten(symbols)) {
    const key = symbolKey(s.path, s.kind);
    if (!out.has(key)) {
      out.set(key, shapeOf(s));
    }
  }
  return out;
}

function removedAfter(before: HistoryEntry, now: ReadonlySet<string>, shapes: ReadonlyMap<string, FunctionShape>): Map<string, FunctionShape> {
  const removed = new Map(before.removed);
  for (const key of before.list) {
    const shape = before.shapes.get(key);
    if (shape && !now.has(key)) {
      removed.delete(key);
      removed.set(key, shape);
    }
  }
  const appeared = [...now].filter((key) => !before.set.has(key)).map((key) => shapes.get(key)!);
  for (const [key, shape] of removed) {
    if (appeared.some((s) => sameBody(s, shape) || Math.abs(s.line - shape.line) <= RENAME_LINE_WINDOW)) {
      removed.delete(key);
    }
  }
  for (const key of removed.keys()) {
    if (removed.size <= MAX_REMOVED) {
      break;
    }
    removed.delete(key);
  }
  return removed;
}

export interface SymbolHistoryState {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}

export interface SymbolHistoryOptions {
  maxFiles?: number;
  maxTotalEntries?: number;
  persistDelayMs?: number;
}

function sameList(a: readonly string[] | undefined, b: readonly string[]): boolean {
  if (!a || a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

export class SymbolHistory {
  private readonly entries = new Map<string, HistoryEntry>();
  private totalEntries = 0;
  private persistTimer: NodeJS.Timeout | undefined;
  private persisting: Promise<void> | undefined;
  private readonly maxFiles: number;
  private readonly maxTotalEntries: number;
  private readonly persistDelayMs: number;

  constructor(
    private readonly state: SymbolHistoryState,
    options: SymbolHistoryOptions = {},
  ) {
    this.maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
    this.maxTotalEntries = options.maxTotalEntries ?? DEFAULT_MAX_TOTAL_ENTRIES;
    this.persistDelayMs = options.persistDelayMs ?? DEFAULT_PERSIST_DELAY_MS;
    this.load();
  }

  get size(): number {
    return this.entries.size;
  }

  get entryCount(): number {
    return this.totalEntries;
  }

  get(key: string): KnownFunctions | undefined {
    const entry = this.entries.get(key);
    return entry && { has: (k, symbol) => entry.set.has(k) || (symbol !== undefined && sameBody(entry.removed.get(k), shapeOf(symbol))) };
  }

  record(key: string, symbols: readonly DetectedSymbol[]): void {
    const list = collectSymbolKeys(symbols);
    if (list.length === 0) {
      return;
    }
    const existing = this.entries.get(key);
    const shapes = shapesOf(symbols);
    this.entries.delete(key);
    if (existing && sameList(existing.list, list)) {
      this.entries.set(key, { ...existing, shapes });
      return;
    }
    const set = new Set(list);
    this.entries.set(key, { list, set, shapes, removed: existing ? removedAfter(existing, set, shapes) : new Map() });
    this.totalEntries += list.length - (existing?.list.length ?? 0);
    this.enforceLimits();
    this.persistSoon();
  }

  delete(key: string): boolean {
    const existing = this.entries.get(key);
    if (!existing) {
      return false;
    }
    this.entries.delete(key);
    this.totalEntries -= existing.list.length;
    this.persistSoon();
    return true;
  }

  prune(keep: (key: string) => boolean): boolean {
    let changed = false;
    for (const [key, entry] of [...this.entries]) {
      if (!keep(key)) {
        this.entries.delete(key);
        this.totalEntries -= entry.list.length;
        changed = true;
      }
    }
    if (changed) {
      this.persistSoon();
    }
    return changed;
  }

  dispose(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = undefined;
      void this.persist();
    }
  }

  async flush(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = undefined;
      await this.persist();
    }
    if (this.persisting) {
      await this.persisting;
    }
  }

  private enforceLimits(): void {
    while (
      this.entries.size > this.maxFiles ||
      (this.entries.size > 1 && this.totalEntries > this.maxTotalEntries)
    ) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest === undefined) {
        break;
      }
      const entry = this.entries.get(oldest)!;
      this.entries.delete(oldest);
      this.totalEntries -= entry.list.length;
    }
  }

  private persistSoon(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = undefined;
      void this.persist();
    }, this.persistDelayMs);
  }

  private load(): void {
    const saved = this.state.get<Record<string, unknown>>(STATE_KEY);
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
      return;
    }
    for (const [k, v] of Object.entries(saved)) {
      if (!Array.isArray(v)) {
        continue;
      }
      const list = v.filter((x): x is string => typeof x === 'string' && x.length > 0);
      if (list.length === 0) {
        continue;
      }
      this.entries.set(k, { list, set: new Set(list), shapes: new Map(), removed: new Map() });
      this.totalEntries += list.length;
    }
    this.enforceLimits();
  }

  private persist(): Promise<void> {
    const data: Record<string, string[]> = {};
    for (const [k, entry] of this.entries) {
      data[k] = entry.list;
    }
    const p = Promise.resolve(this.state.update(STATE_KEY, Object.keys(data).length ? data : undefined)).then(
      () => undefined,
      () => undefined,
    );
    this.persisting = p;
    void p.finally(() => {
      if (this.persisting === p) {
        this.persisting = undefined;
      }
    });
    return p;
  }
}
