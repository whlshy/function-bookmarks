import * as assert from 'assert';
import * as fc from 'fast-check';
import { StoreData } from '../../../src/storage/marks';
import { collectSymbolKeys, reconcileFile } from '../../../src/storage/reconcile';
import { detect } from '../helpers';
import { check, TIMEOUT_MS } from './check';

const FILE = 'a.py';

interface Fn {
  name: string;
  body: number;
  marked: boolean;
}

const source = (fns: readonly Fn[]) => fns.map((f) => [`def ${f.name}():`, ...Array.from({ length: f.body }, () => '    pass'), ''].join('\n')).join('\n');
const symbolsOf = (fns: readonly Fn[]) => detect(source(fns), 'python').symbols;

function marksOf(fns: readonly Fn[]): StoreData {
  const symbols = symbolsOf(fns);
  return {
    version: 1,
    bookmarks: [],
    symbols: fns.flatMap((f, i) => (f.marked ? [{ file: FILE, path: f.name, kind: symbols[i].kind, favorite: true, note: f.name, line: symbols[i].nameLine }] : [])),
  };
}

const pathByNote = (d: StoreData): Record<string, string> => Object.fromEntries(d.symbols.map((m) => [m.note, m.path]));

const fnsArb: fc.Arbitrary<Fn[]> = fc
  .array(fc.record({ body: fc.integer({ min: 1, max: 4 }), marked: fc.boolean() }), { minLength: 1, maxLength: 8 })
  .map((list) => list.map((f, i) => ({ ...f, name: `fn_${i}` })));

describe('隨機測試：函式改名', function () {
  this.timeout(TIMEOUT_MS);

  it('刪除函式、調換順序、插入新函式：書籤不會跑到原本就有的函式', () => {
    check(fc.tuple(fnsArb, fc.infiniteStream(fc.nat(3))), ([before, dice]) => {
      const names = new Set(before.map((f) => f.name));
      const after = before.flatMap((f, i) => {
        const roll = dice.next().value;
        return roll === 0 ? [] : roll === 1 ? [{ name: `added_${i}`, body: 1, marked: false }, f] : [f];
      });
      const known = new Set(collectSymbolKeys(symbolsOf(before)));
      const marks = marksOf(before);
      const result = reconcileFile(marks, FILE, symbolsOf(after), known);
      result.symbols.forEach((m, i) => {
        const was = marks.symbols[i];
        assert.ok(m.path === was.path || Math.abs(m.line! - was.line!) <= 3, `${was.path} 的書籤跳了 ${Math.abs(m.line! - was.line!)} 行到 ${m.path}`);
      });
      for (const [original, path] of Object.entries(pathByNote(result))) {
        assert.ok(path === original || !names.has(path), `${original} 的書籤跑到 ${path}`);
        if (after.some((f) => f.name === original)) {
          assert.strictEqual(path, original, `${original} 還在，書籤卻改指向 ${path}`);
        }
      }
      assert.strictEqual(result.symbols.length, marksOf(before).symbols.length, '書籤數量變了');
    });
  });

  it('改名的同時在下面緊接著加新函式：書籤跟著同一行的那個函式', () => {
    check(fc.tuple(fnsArb, fc.nat(7)), ([list, pick]) => {
      const target = pick % list.length;
      const before = list.map((f, i) => (i === target ? { ...f, body: 1, marked: true } : f));
      const after = before.flatMap((f, i) => (i === target ? [{ ...f, name: 'renamed' }, { name: 'added', body: 1, marked: false }] : [f]));
      const moved = reconcileFile(marksOf(before), FILE, symbolsOf(after), new Set(collectSymbolKeys(symbolsOf(before))));
      assert.strictEqual(pathByNote(moved)[before[target].name], 'renamed');
    });
  });

  it('只改一個函式的名稱：書籤跟著走，改回來也跟著回來', () => {
    check(fc.tuple(fnsArb, fc.nat(7)), ([before, pick]) => {
      const target = pick % before.length;
      const after = before.map((f, i) => (i === target ? { ...f, name: 'renamed' } : f));
      const moved = reconcileFile(marksOf(before), FILE, symbolsOf(after), new Set(collectSymbolKeys(symbolsOf(before))));
      const want = Object.fromEntries(before.flatMap((f, i) => (f.marked ? [[f.name, after[i].name]] : [])));
      assert.deepStrictEqual(pathByNote(moved), want);
      const back = reconcileFile(moved, FILE, symbolsOf(before), new Set(collectSymbolKeys(symbolsOf(after))));
      assert.deepStrictEqual(pathByNote(back), Object.fromEntries(before.filter((f) => f.marked).map((f) => [f.name, f.name])));
    });
  });
});
