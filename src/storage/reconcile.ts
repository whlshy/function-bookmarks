import { findByPath } from '../detection/engine';
import { DetectedSymbol } from '../detection/types';
import { StoreData, SymbolMark } from './marks';

export const RENAME_LINE_WINDOW = 3;

export interface KnownFunctions {
  has(key: string, symbol?: DetectedSymbol): boolean;
}

export function flatten(list: readonly DetectedSymbol[], out: DetectedSymbol[] = []): DetectedSymbol[] {
  for (const s of list) {
    out.push(s);
    flatten(s.children, out);
  }
  return out;
}

export function symbolKey(path: string, kind: string): string {
  return `${kind}\u0000${path}`;
}

export function collectSymbolKeys(symbols: readonly DetectedSymbol[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of flatten(symbols)) {
    if (s.kind === 'reference') {
      continue;
    }
    const k = symbolKey(s.path, s.kind);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out;
}

export function reconcileFile(
  data: StoreData,
  file: string,
  symbols: DetectedSymbol[],
  knownBefore?: KnownFunctions,
): StoreData {
  const marks = data.symbols.filter((m) => m.file === file);
  if (marks.length === 0) {
    return data;
  }
  const all = flatten(symbols).filter((s) => s.kind !== 'reference');
  const used = new Set(marks.map((m) => symbolKey(m.path, m.kind)));
  const updates = new Map<SymbolMark, Partial<SymbolMark>>();

  const missing: SymbolMark[] = [];
  for (const m of marks) {
    const hit = findByPath(symbols, m.path, m.kind);
    if (hit && hit.kind === m.kind) {
      if (m.line !== hit.nameLine) {
        updates.set(m, { line: hit.nameLine });
      }
    } else {
      missing.push(m);
    }
  }

  for (const m of missing) {
    if (m.line === undefined) {
      continue;
    }
    const near = all.filter((s) => {
      if (s.kind !== m.kind || Math.abs(s.nameLine - m.line!) > RENAME_LINE_WINDOW) {
        return false;
      }
      const k = symbolKey(s.path, s.kind);
      return !used.has(k) && !knownBefore?.has(k, s);
    });
    const sameLine = near.filter((s) => s.nameLine === m.line);
    const candidates = sameLine.length ? sameLine : near;
    if (candidates.length !== 1) {
      continue;
    }
    const target = candidates[0];
    used.delete(symbolKey(m.path, m.kind));
    used.add(symbolKey(target.path, target.kind));
    updates.set(m, { path: target.path, line: target.nameLine });
  }

  if (updates.size === 0) {
    return data;
  }
  return {
    ...data,
    symbols: data.symbols.map((m) => {
      const u = updates.get(m);
      return u ? { ...m, ...u } : m;
    }),
  };
}
