import { findByPath } from '../detection/engine';
import { DetectedSymbol } from '../detection/types';
import { StoreData, SymbolMark } from './marks';

export const RENAME_LINE_WINDOW = 3;

function flatten(list: DetectedSymbol[], out: DetectedSymbol[] = []): DetectedSymbol[] {
  for (const s of list) {
    out.push(s);
    flatten(s.children, out);
  }
  return out;
}

const keyOf = (path: string, kind: string) => `${kind}\u0000${path}`;

export function reconcileFile(data: StoreData, file: string, symbols: DetectedSymbol[]): StoreData {
  const marks = data.symbols.filter((m) => m.file === file);
  if (marks.length === 0) {
    return data;
  }
  const all = flatten(symbols).filter((s) => s.kind !== 'reference');
  const used = new Set(marks.map((m) => keyOf(m.path, m.kind)));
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
    const near = all.filter(
      (s) => s.kind === m.kind && Math.abs(s.nameLine - m.line!) <= RENAME_LINE_WINDOW && !used.has(keyOf(s.path, s.kind)),
    );
    const sameLine = near.filter((s) => s.nameLine === m.line);
    const candidates = sameLine.length ? sameLine : near;
    if (candidates.length !== 1) {
      continue;
    }
    const target = candidates[0];
    used.delete(keyOf(m.path, m.kind));
    used.add(keyOf(target.path, target.kind));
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
