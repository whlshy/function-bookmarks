import { DetectedSymbol } from '../detection/types';

export function splitTemplateTarget(target: string): { file: string; partial?: string } {
  const i = target.indexOf('#');
  if (i === -1) {
    return { file: target };
  }
  return { file: target.slice(0, i), partial: target.slice(i + 1) || undefined };
}

export function bladeViewFile(name: string): string {
  const [first, second] = name.split('::');
  const view = (second ?? first).replace(/\./g, '/');
  return `${second === undefined ? '' : `vendor/${first}/`}${view}.blade.php`;
}

export function extendsTarget(symbols: DetectedSymbol[]): string | undefined {
  return symbols.find((s) => s.ruleId === 'dj-extends')?.target;
}

export function collectBlocks(symbols: DetectedSymbol[], out = new Map<string, DetectedSymbol>()): Map<string, DetectedSymbol> {
  for (const s of symbols) {
    if (s.kind === 'block' && s.ruleId === 'dj-block' && !out.has(s.name)) {
      out.set(s.name, s);
    }
    collectBlocks(s.children, out);
  }
  return out;
}

export function findPartial(symbols: DetectedSymbol[], name: string): DetectedSymbol | undefined {
  for (const s of symbols) {
    if (s.kind === 'partial' && s.name === name) {
      return s;
    }
    const hit = findPartial(s.children, name);
    if (hit) {
      return hit;
    }
  }
  return undefined;
}

export function pickClosest(fromRel: string, candidates: string[]): string | undefined {
  if (candidates.length <= 1) {
    return candidates[0];
  }
  const from = fromRel.split('/');
  const score = (c: string) => {
    const parts = c.split('/');
    let n = 0;
    while (n < from.length && n < parts.length && from[n] === parts[n]) {
      n++;
    }
    return n;
  };
  return [...candidates].sort((a, b) => score(b) - score(a) || a.length - b.length || a.localeCompare(b))[0];
}

export interface AncestorBlock<T> {
  template: T;
  symbol: DetectedSymbol;
}

export async function findOverrides<T>(
  symbols: DetectedSymbol[],
  load: (target: string, from: T | undefined) => Promise<{ template: T; key: string; symbols: DetectedSymbol[] } | undefined>,
  selfKey?: string,
  maxDepth = 6,
): Promise<Map<string, AncestorBlock<T>>> {
  const result = new Map<string, AncestorBlock<T>>();
  const wanted = new Set(collectBlocks(symbols).keys());
  const visited = new Set<string>(selfKey ? [selfKey] : []);
  let target = extendsTarget(symbols);
  let from: T | undefined;
  for (let depth = 0; target && depth < maxDepth && wanted.size > 0; depth++) {
    const parent = await load(target, from);
    if (!parent || visited.has(parent.key)) {
      break;
    }
    visited.add(parent.key);
    for (const [name, sym] of collectBlocks(parent.symbols)) {
      if (wanted.has(name)) {
        result.set(name, { template: parent.template, symbol: sym });
        wanted.delete(name);
      }
    }
    target = extendsTarget(parent.symbols);
    from = parent.template;
  }
  return result;
}
