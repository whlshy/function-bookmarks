import * as fc from 'fast-check';

const COMMON = ['', '}', '  }', 'return;', '    return null;', 'pass', 'break;', '  </div>', 'end'];

export const lineArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.nat(100000).map((n) => `  stmt_${n}(a, b);`) },
  { weight: 1, arbitrary: fc.constantFrom(...COMMON) },
);

export const linesArb = (maxLength = 40): fc.Arbitrary<string[]> => fc.array(lineArb, { minLength: 1, maxLength });

export interface Splice {
  at: number;
  remove: number;
  insert: string[];
}

export function applySplices(old: readonly string[], splices: readonly Splice[]): { lines: string[]; origin: (number | undefined)[] } {
  let items: { text: string; origin: number | undefined }[] = old.map((text, origin) => ({ text, origin }));
  for (const s of splices) {
    const at = Math.min(s.at, items.length);
    items = [...items.slice(0, at), ...s.insert.map((text) => ({ text, origin: undefined })), ...items.slice(at + s.remove)];
  }
  return { lines: items.map((i) => i.text), origin: items.map((i) => i.origin) };
}

const splicesOf = (inserted: fc.Arbitrary<string>): fc.Arbitrary<Splice[]> =>
  fc.array(fc.record({ at: fc.nat(45), remove: fc.nat(4), insert: fc.array(inserted, { maxLength: 5 }) }), { minLength: 1, maxLength: 4 });

export const splicesArb = splicesOf(lineArb);

export const freshSplicesArb = splicesOf(fc.nat(100000).map((n) => `  added_${n}();`));

export function isUnique(lines: readonly string[], text: string): boolean {
  return lines.filter((l) => l.trim() === text.trim()).length === 1;
}
