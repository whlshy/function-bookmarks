import { findByPath } from '../detection/engine';
import { DetectedSymbol, SymbolKindName } from '../detection/types';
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

const CALLABLE: readonly SymbolKindName[] = ['function', 'method'];
const OPERATOR_SIGN_RE = /(?<=(?:^|\W)(?:operator|unary_))\W+$/;

export function isNamed(path: string, currentName: string): boolean {
  return [currentName, currentName.replace(OPERATOR_SIGN_RE, '')].some((name) => path === name || path.endsWith(`.${name}`));
}

export function canBecome(before: Pick<SymbolMark, 'path' | 'kind'>, after: Pick<DetectedSymbol, 'name' | 'kind'>): boolean {
  return before.kind === after.kind || (CALLABLE.includes(before.kind) && CALLABLE.includes(after.kind) && isNamed(before.path, after.name));
}

const BEST_MATCH_FIRST: readonly ((mark: SymbolMark, symbol: DetectedSymbol) => boolean)[] = [
  (m, s) => isNamed(m.path, s.name) && s.nameLine === m.line,
  (m, s) => isNamed(m.path, s.name),
  (m, s) => s.nameLine === m.line,
  () => true,
];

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

  const waiting = missing.map((mark) => ({
    mark,
    near: all.filter((s) => canBecome(mark, s) && Math.abs(s.nameLine - (mark.line ?? NaN)) <= RENAME_LINE_WINDOW && !knownBefore?.has(symbolKey(s.path, s.kind), s)),
  }));
  for (const fits of BEST_MATCH_FIRST) {
    const claims = new Map<string, { target: DetectedSymbol; claimants: SymbolMark[] }>();
    for (const { mark, near } of waiting) {
      const [target, ...others] = updates.has(mark) ? [] : near.filter((s) => fits(mark, s) && !used.has(symbolKey(s.path, s.kind)));
      const key = target && symbolKey(target.path, target.kind);
      if (key !== undefined && others.every((s) => symbolKey(s.path, s.kind) === key)) {
        claims.set(key, { target, claimants: [...(claims.get(key)?.claimants ?? []), mark] });
      }
    }
    for (const [key, { target, claimants: [mark, ...rivals] }] of claims) {
      if (!rivals.length) {
        used.delete(symbolKey(mark.path, mark.kind));
        used.add(key);
        updates.set(mark, { path: target.path, kind: target.kind, line: (findByPath(symbols, target.path, target.kind) ?? target).nameLine });
      }
    }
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
