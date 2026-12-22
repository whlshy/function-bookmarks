import * as assert from 'assert';
import * as fc from 'fast-check';
import { LineBookmark } from '../../../src/bookmarks/model';
import { emptyStore, parseStore, serializeStore, StoreData, SymbolMark } from '../../../src/storage/marks';
import { mergeThreeWay } from '../../../src/storage/merge3way';
import { check, TIMEOUT_MS } from './check';

const FILES = ['a.ts', 'src/b.ts', 'src/中文.ts'];
const PATHS = ['foo', 'Bar.baz', 'Bar.qux', 'main'];

const textArb = fc.option(fc.constantFrom('甲', '乙', 'x < y', '第一行\n第二行'), { nil: undefined });
const tagsArb = fc.option(fc.uniqueArray(fc.constantFrom('api', 'todo', '重要'), { minLength: 1 }), { nil: undefined });
const numberArb = fc.option(fc.integer({ min: 1, max: 9 }), { nil: undefined });
const colorArb = fc.option(fc.constantFrom('red', 'blue'), { nil: undefined });

const bookmarkArb = (id: string): fc.Arbitrary<LineBookmark> =>
  fc.record({
    id: fc.constant(id),
    file: fc.constantFrom(...FILES),
    line: fc.nat(30),
    label: textArb,
    note: textArb,
    tags: tagsArb,
    number: numberArb,
    color: colorArb,
    status: fc.constantFrom(undefined, 'lost' as const, 'notOnBranch' as const),
  });

const symbolArb = (file: string, path: string): fc.Arbitrary<SymbolMark> =>
  fc.record({
    file: fc.constant(file),
    path: fc.constant(path),
    kind: fc.constant('function' as const),
    favorite: fc.constant(true),
    alias: textArb,
    note: textArb,
    tags: tagsArb,
    number: numberArb,
    color: colorArb,
    line: fc.nat(30),
  });

const IDS = ['b1', 'b2', 'b3', 'b4', 'b5'];
const KEYS = FILES.slice(0, 2).flatMap((file) => PATHS.map((path) => ({ file, path })));

function uniqueNumbers(data: StoreData): StoreData {
  const used = new Set<number>();
  const claim = <T extends { number?: number }>(item: T): T => {
    if (item.number === undefined || !used.has(item.number)) {
      if (item.number !== undefined) {
        used.add(item.number);
      }
      return item;
    }
    return { ...item, number: undefined };
  };
  return { ...data, symbols: data.symbols.map(claim), bookmarks: (data.bookmarks ?? []).map(claim) };
}

const storeArb: fc.Arbitrary<StoreData> = fc
  .record({
    bookmarks: fc.subarray(IDS).chain((ids) => fc.tuple(...ids.map(bookmarkArb))),
    symbols: fc.subarray(KEYS).chain((keys) => fc.tuple(...keys.map((k) => symbolArb(k.file, k.path)))),
    tagColors: fc.dictionary(fc.constantFrom('api', 'todo'), fc.constantFrom('red', 'blue')),
  })
  .map((d) => uniqueNumbers({ version: 1, bookmarks: d.bookmarks, symbols: d.symbols, tagColors: d.tagColors }));

const text = (d: StoreData) => serializeStore(d);
const numbersOf = (d: StoreData) => [...d.symbols, ...(d.bookmarks ?? [])].flatMap((m) => (m.number === undefined ? [] : [m.number]));
const idsOf = (d: StoreData) => new Set((d.bookmarks ?? []).map((b) => b.id));
const keysOf = (d: StoreData) => new Set(d.symbols.map((m) => `${m.file}#${m.path}`));

describe('隨機測試：書籤檔', function () {
  this.timeout(TIMEOUT_MS);

  it('存檔再讀回再存檔，內容完全相同，也和原本的順序無關', () => {
    check(storeArb, (d) => {
      const saved = text(d);
      assert.strictEqual(text(parseStore(saved)!), saved);
      assert.strictEqual(text({ ...d, symbols: [...d.symbols].reverse(), bookmarks: [...(d.bookmarks ?? [])].reverse() }), saved);
    });
  });

  it('只有一邊改過：合併結果就是改過的那一邊', () => {
    check(fc.tuple(storeArb, storeArb), ([base, changed]) => {
      assert.strictEqual(text(mergeThreeWay(base, base, changed)), text(changed), '只有磁碟改過');
      assert.strictEqual(text(mergeThreeWay(base, changed, base)), text(changed), '只有編輯器改過');
    });
  });

  it('兩邊改成一樣：合併結果不變', () => {
    check(fc.tuple(storeArb, storeArb), ([base, changed]) => {
      assert.strictEqual(text(mergeThreeWay(base, changed, changed)), text(changed));
    });
  });

  it('兩邊各自新增的書籤都要保留，號碼不可重複', () => {
    check(fc.tuple(storeArb, storeArb), ([local, disk]) => {
      const merged = mergeThreeWay(emptyStore(), local, disk);
      assert.deepStrictEqual([...idsOf(merged)].sort(), [...new Set([...idsOf(local), ...idsOf(disk)])].sort());
      assert.deepStrictEqual([...keysOf(merged)].sort(), [...new Set([...keysOf(local), ...keysOf(disk)])].sort());
      const numbers = numbersOf(merged);
      assert.strictEqual(new Set(numbers).size, numbers.length, `號碼重複：${numbers.join(',')}`);
    });
  });

  it('任意三方：兩邊都還留著的書籤不會不見，兩邊都刪掉的不會回來', () => {
    check(fc.tuple(storeArb, storeArb, storeArb), ([base, local, disk]) => {
      const merged = idsOf(mergeThreeWay(base, local, disk));
      for (const id of IDS) {
        const l = idsOf(local).has(id);
        const d = idsOf(disk).has(id);
        if (l && d) {
          assert.ok(merged.has(id), `${id} 兩邊都在，合併後不見了`);
        }
        if (!l && !d) {
          assert.ok(!merged.has(id), `${id} 兩邊都沒有，合併後出現了`);
        }
      }
    });
  });

  it('把合併結果存回兩邊後再合併一次，不再有任何改變', () => {
    check(fc.tuple(storeArb, storeArb, storeArb), ([base, local, disk]) => {
      const once = mergeThreeWay(base, local, disk);
      const numbers = numbersOf(once);
      assert.strictEqual(new Set(numbers).size, numbers.length, `號碼重複：${numbers.join(',')}`);
      assert.strictEqual(text(mergeThreeWay(disk, once, disk)), text(once));
      assert.strictEqual(text(mergeThreeWay(once, once, once)), text(once));
    });
  });

  it('編輯器裡函式改名、同時命令列改了同一個函式的備註：改名與備註都要保留', () => {
    check(fc.tuple(storeArb, fc.nat(7)), ([data, pick]) => {
      const base = { ...data, symbols: data.symbols.map((m, i) => ({ ...m, alias: `名稱${i}` })) };
      if (!base.symbols.length) {
        return;
      }
      const target = base.symbols[pick % base.symbols.length];
      const local = { ...base, symbols: base.symbols.map((m) => (m === target ? { ...m, path: 'Renamed.fn', line: 40 } : m)) };
      const disk = { ...base, symbols: base.symbols.map((m) => (m === target ? { ...m, note: '命令列改的備註' } : m)) };
      const merged = mergeThreeWay(base, local, disk);
      assert.strictEqual(merged.symbols.length, base.symbols.length);
      assert.strictEqual(merged.symbols.find((m) => m.file === target.file && m.path === 'Renamed.fn')?.note, '命令列改的備註');
      assert.ok(!keysOf(merged).has(`${target.file}#${target.path}`), '舊名稱還留著');
    });
  });

  it('合併不會改到傳進來的資料', () => {
    check(fc.tuple(storeArb, storeArb, storeArb), (stores) => {
      const before = JSON.stringify(stores);
      mergeThreeWay(...stores);
      assert.strictEqual(JSON.stringify(stores), before);
    });
  });
});
