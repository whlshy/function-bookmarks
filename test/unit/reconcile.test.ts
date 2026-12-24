import * as assert from 'assert';
import { SymbolKindName } from '../../src/detection/types';
import { emptyStore, findMark, setAlias, setFavorite, setNote, setTags, StoreData } from '../../src/storage/marks';
import { collectSymbolKeys, reconcileFile } from '../../src/storage/reconcile';
import { SymbolHistory, SymbolHistoryState } from '../../src/storage/symbolHistory';
import { detect, lines } from './helpers';

const now = new Date('2026-11-20T00:00:00Z');
const F = 'app/views.py';

function marked(): StoreData {
  let d = setFavorite(emptyStore(), { file: F, path: 'ArticleView.get', kind: 'method' }, true, 1, now);
  d = setTags(d, { file: F, path: 'ArticleView.get', kind: 'method' }, ['api']);
  d = setAlias(d, { file: F, path: 'ArticleView.get', kind: 'method' }, '文章頁', 'get', 1);
  d = setNote(d, { file: F, path: 'ArticleView.get', kind: 'method' }, '說明', 1);
  return d;
}

const original = lines('class ArticleView:', '    def get(self):', '        pass', '    def post(self):', '        pass');

describe('函式改名後轉移書籤（reconcileFile）', () => {
  it('名稱沒變：只更新最後已知行號；沒有變化時回傳原物件', () => {
    const d = marked();
    assert.strictEqual(reconcileFile(d, F, detect(original, 'python').symbols), d);
    const moved = reconcileFile(d, F, detect(`\n\n${original}`, 'python').symbols);
    assert.strictEqual(findMark(moved, { file: F, path: 'ArticleView.get', kind: 'method' })?.line, 3);
  });

  it('同一行的函式改名：書籤、自訂名稱、備註、標籤全部轉到新名稱', () => {
    const renamed = original.replace('def get(', 'def get_list(');
    const d = reconcileFile(marked(), F, detect(renamed, 'python').symbols);
    assert.strictEqual(findMark(d, { file: F, path: 'ArticleView.get', kind: 'method' }), undefined);
    const m = findMark(d, { file: F, path: 'ArticleView.get_list', kind: 'method' });
    assert.deepStrictEqual(
      { favorite: m?.favorite, alias: m?.alias, note: m?.note, tags: m?.tags, line: m?.line, addedAt: m?.addedAt },
      { favorite: true, alias: '文章頁', note: '說明', tags: ['api'], line: 1, addedAt: now.toISOString() },
    );
  });

  it('類別改名：方法的路徑跟著變，依行號各自找回', () => {
    const renamed = original.replace('class ArticleView', 'class Article');
    const d = reconcileFile(marked(), F, detect(renamed, 'python').symbols);
    assert.ok(findMark(d, { file: F, path: 'Article.get', kind: 'method' })?.favorite);
  });

  it('改名同時位移 3 行內也找得回來；超過就不猜', () => {
    const near = reconcileFile(marked(), F, detect(`\n\n${original.replace('def get(', 'def fetch(')}`, 'python').symbols);
    assert.ok(findMark(near, { file: F, path: 'ArticleView.fetch', kind: 'method' }));
    const far = reconcileFile(marked(), F, detect(`\n\n\n\n\n${original.replace('def get(', 'def fetch(')}`, 'python').symbols);
    assert.ok(findMark(far, { file: F, path: 'ArticleView.get', kind: 'method' }), '維持原樣，顯示找不到函式');
  });

  it('不會搶走已經有標記的函式；附近有多個候選時不猜', () => {
    let d = marked();
    d = setFavorite(d, { file: F, path: 'ArticleView.post', kind: 'method' }, true, 3, now);
    const deleted = lines('class ArticleView:', '    def post(self):', '        pass');
    const r = reconcileFile(d, F, detect(deleted, 'python').symbols);
    assert.ok(findMark(r, { file: F, path: 'ArticleView.get', kind: 'method' }), 'get 的書籤留著，顯示找不到');
    assert.strictEqual(findMark(r, { file: F, path: 'ArticleView.post', kind: 'method' })?.alias, undefined);

    const two = lines('class ArticleView:', '    x = 1', '    def a(self):', '        pass', '    def b(self):', '        pass');
    const r2 = reconcileFile(marked(), F, detect(two, 'python').symbols);
    assert.ok(findMark(r2, { file: F, path: 'ArticleView.get', kind: 'method' }));
  });

  it('種類不同不轉移（例如函式變成類別）', () => {
    const r = reconcileFile(marked(), F, detect(lines('class ArticleView:', '    class get_list:', '        pass'), 'python').symbols);
    assert.ok(findMark(r, { file: F, path: 'ArticleView.get', kind: 'method' }));
  });

  it('函式搬進類別或移出來：名稱相同就跟著走，種類一起更新', () => {
    const before = lines('def total(a):', '    return a', 'def other():', '    pass');
    const wrapped = lines('class Cart:', '    def total(a):', '        return a', 'def added():', '    pass', 'def other():', '    pass');
    const key = { file: F, path: 'total', kind: 'function' as const };
    const d = setNote(setFavorite(emptyStore(), key, true, 0, now), key, '說明', 0);
    const known = new Set(collectSymbolKeys(detect(before, 'python').symbols));
    const inside = reconcileFile(d, F, detect(wrapped, 'python').symbols, known);
    assert.deepStrictEqual(inside.symbols.map(({ path, kind, line, note, favorite }) => ({ path, kind, line, note, favorite })), [{ path: 'Cart.total', kind: 'method', line: 1, note: '說明', favorite: true }]);
    const outside = reconcileFile(inside, F, detect(before, 'python').symbols, new Set(collectSymbolKeys(detect(wrapped, 'python').symbols)));
    assert.deepStrictEqual(outside.symbols.map(({ path, kind, line }) => ({ path, kind, line })), [{ path: 'total', kind: 'function', line: 0 }]);
  });

  it('偵測方式更新後種類或上層不同（例如 GoogleTest 測試裡的類別）：同一行的同名函式接得上', () => {
    const text = lines('TEST(Cart, Adds) {', '  struct Item {', '    int price() {', '    }', '  };', '}');
    let d = setFavorite(emptyStore(), { file: F, path: 'Item', kind: 'class' }, true, 1, now);
    d = setFavorite(d, { file: F, path: 'price', kind: 'function' }, true, 2, now);
    const r = reconcileFile(d, F, detect(text, 'cpp').symbols, new Set(['class\u0000Item', 'function\u0000price']));
    assert.deepStrictEqual(r.symbols.map(({ path, kind }) => `${kind} ${path}`), ['class Cart.Adds.Item', 'method Cart.Adds.Item.price']);
  });

  it('以前的版本把運算子記成不含符號的名稱：同一行的運算子接得上，種類一起更新', () => {
    const follow = (languageId: string, text: string, path: string, kind: SymbolKindName, line: number) =>
      reconcileFile(setFavorite(emptyStore(), { file: F, path, kind }, true, line, now), F, detect(text, languageId).symbols, new Set([`${kind}\u0000${path}`])).symbols.map((m) => `${m.kind} ${m.path}`);
    const calls = lines('struct Hash {', '  int operator()(int a) const {', '    return a;', '  }', '  int operator()(long a) const {', '    return 1;', '  }', '};');
    assert.deepStrictEqual(follow('cpp', calls, 'operator', 'function', 1), ['method Hash.operator()']);
    assert.deepStrictEqual(follow('cpp', lines('namespace ns {', 'int Range<T>::operator()(int a) {', '  return a;', '}', '}'), 'ns.Range<T>::operator', 'method', 1), ['function ns.Range<T>::operator()']);
    assert.deepStrictEqual(follow('scala', lines('class Num {', '  def unary_-() = 1', '}'), 'unary_', 'function', 1), ['method Num.unary_-']);
    const moved = ['void helper() {}', 'struct Hash {', '  int operator()(int a) { return a; }', '};', 'void bar() {}'];
    assert.deepStrictEqual(follow('cpp', lines(...moved), 'operator', 'function', 0), ['method Hash.operator()']);
    const two = setFavorite(setFavorite(emptyStore(), { file: F, path: 'operator', kind: 'function' }, true, 1, now), { file: F, path: 'foo', kind: 'function' }, true, 3, now);
    assert.deepStrictEqual(reconcileFile(two, F, detect(lines(...moved), 'cpp').symbols, new Set(['function\u0000operator', 'function\u0000foo', 'function\u0000helper'])).symbols.map((m) => `${m.kind} ${m.path}`).sort(), ['function bar', 'method Hash.operator()']);
    assert.deepStrictEqual(follow('ruby', lines('class Cart', '  def save!', '  end', 'end'), 'save', 'function', 1), ['function save']);
  });

  describe('附近有好幾個可能的函式', () => {
    const following = (languageId: string, before: string[], after: string[], marks: [string, SymbolKindName, number][], isKnown = true) => {
      const data = marks.reduce((d, [path, kind, line]) => setAlias(d, { file: F, path, kind }, `${path} ${line}`, path, line), emptyStore());
      const known = isKnown ? new Set(collectSymbolKeys(detect(lines(...before), languageId).symbols)) : undefined;
      return reconcileFile(data, F, detect(lines(...after), languageId).symbols, known).symbols.map((m) => `${m.alias} → ${m.kind} ${m.path}`);
    };

    it('包進同種類的外層時，跟著同名的函式或類別，不會留在外層', () => {
      assert.deepStrictEqual(following('python', ['class Foo:', '    pass'], ['class Outer:', '    class Foo:', '        pass'], [['Foo', 'class', 0]]), ['Foo 0 → class Outer.Foo']);
      assert.deepStrictEqual(following('python', ['def inner():', '    pass'], ['def outer():', '    def inner():', '        pass'], [['inner', 'function', 0]]), ['inner 0 → function outer.inner']);
      assert.deepStrictEqual(following('elixir', ['defmodule B do', 'end'], ['defmodule A do', '  defmodule B do', '  end', 'end'], [['B', 'class', 0]]), ['B 0 → class A.B']);
      assert.deepStrictEqual(following('swift', ['struct A {', '  func f() {}', '}'], ['struct A {', '  var body: some View {', '    func f() {}', '  }', '}'], [['A.f', 'method', 1]]), ['A.f 1 → function A.body.f']);
    });

    it('有同名建構子的類別搬進外層，仍然接到類別', () => {
      const item = ['struct Item {', '  Item() {}', '  int price() { return 1; }', '};'];
      assert.deepStrictEqual(following('cpp', item, ['TEST(Cart, Adds) {', ...item, '}'], [['Item', 'class', 0]]), ['Item 0 → class Cart.Adds.Item']);
    });

    it('函式換成同名的類別、建構子刪掉後只剩類別，都不轉移', () => {
      assert.deepStrictEqual(following('python', ['def Item():', '    pass'], ['class Item:', '    pass'], [['Item', 'function', 0]]), ['Item 0 → function Item']);
      assert.deepStrictEqual(following('java', [], ['class Box {', '  int x;', '}'], [['Box.Box', 'method', 1]], false), ['Box.Box 1 → method Box.Box']);
    });

    it('刪掉一個函式、同時把下一個改名時，改名的書籤接得上，刪掉的不會搶走', () => {
      assert.deepStrictEqual(following('python', ['def a(): pass', 'def b(): pass'], ['# 已刪除', 'def b2(): pass'], [['a', 'function', 0], ['b', 'function', 1]]).sort(), ['a 0 → function a', 'b 1 → function b2']);
      const zig = ['const f = struct {', '  fn f() void {}', '}.f;'];
      assert.deepStrictEqual(following('zig', [], zig, [['f', 'class', 0], ['f.f', 'method', 1]], false).sort(), ['f 0 → class f', 'f.f 1 → function f']);
    });

    it('多載的函式是同一個書籤：一個書籤接得上，兩個書籤搶同一個名稱時不猜，也不會變成重複的書籤', () => {
      const overloads = ['void z(int a) {}', 'void z(double a) {}'];
      assert.deepStrictEqual(following('cpp', ['namespace A { void z(int a) {} }'], overloads, [['A.z', 'function', 0]]), ['A.z 0 → function z']);
      assert.deepStrictEqual(following('cpp', [], overloads, [['A.z', 'method', 0], ['B.z', 'method', 1]]).sort(), ['A.z 0 → method A.z', 'B.z 1 → method B.z']);
      assert.deepStrictEqual(following('dart', ['int x() => 1;', 'int y() => 1;'], ['int get z => 1;', 'set z(int v) {}'], [['x', 'function', 0], ['y', 'function', 1]]).sort(), ['x 0 → function x', 'y 1 → function y']);
    });

    it('兩個書籤都只能接到同一個函式時不猜', () => {
      assert.deepStrictEqual(following('python', ['def a(): pass', '', 'def b(): pass'], ['', 'def c(): pass', ''], [['a', 'function', 0], ['b', 'function', 2]]).sort(), ['a 0 → function a', 'b 2 → function b']);
    });
  });

  it('其他檔案的標記不受影響', () => {
    const d = setFavorite(marked(), { file: 'other.py', path: 'f', kind: 'function' }, true, 0, now);
    const r = reconcileFile(d, F, detect(original.replace('def get(', 'def g('), 'python').symbols);
    assert.ok(findMark(r, { file: 'other.py', path: 'f', kind: 'function' }));
  });

  it('刪除函式後下方既有函式補位到同一行時，不可把書籤轉給既有函式；復原後回到原函式', () => {
    const initial = lines('def foo():', '    pass', '', 'def bar():', '    pass', '', 'def baz():', '    pass');
    const deleted = lines('def bar():', '    pass', '', 'def baz():', '    pass');
    const beforeSyms = detect(initial, 'python').symbols;
    const afterSyms = detect(deleted, 'python').symbols;
    const known = new Set(collectSymbolKeys(beforeSyms));

    let d = setFavorite(emptyStore(), { file: F, path: 'foo', kind: 'function' }, true, 0, now);
    d = setAlias(d, { file: F, path: 'foo', kind: 'function' }, '入口', 'foo', 0);
    d = setNote(d, { file: F, path: 'foo', kind: 'function' }, '說明', 0);

    const afterDelete = reconcileFile(d, F, afterSyms, known);
    assert.ok(findMark(afterDelete, { file: F, path: 'foo', kind: 'function' })?.favorite);
    assert.strictEqual(findMark(afterDelete, { file: F, path: 'foo', kind: 'function' })?.alias, '入口');
    assert.strictEqual(findMark(afterDelete, { file: F, path: 'foo', kind: 'function' })?.note, '說明');
    assert.strictEqual(findMark(afterDelete, { file: F, path: 'bar', kind: 'function' }), undefined);

    const knownAfterDelete = new Set(collectSymbolKeys(afterSyms));
    const afterUndo = reconcileFile(afterDelete, F, beforeSyms, knownAfterDelete);
    assert.ok(findMark(afterUndo, { file: F, path: 'foo', kind: 'function' })?.favorite);
    assert.strictEqual(findMark(afterUndo, { file: F, path: 'foo', kind: 'function' })?.line, 0);
    assert.strictEqual(findMark(afterUndo, { file: F, path: 'bar', kind: 'function' }), undefined);
  });

  it('有先前紀錄時，真正改名與類別改名仍可轉移，改名後又復原書籤回到原函式', () => {
    const initial = lines('def foo():', '    pass', '', 'def bar():', '    pass');
    const renamed = lines('def fooNew():', '    pass', '', 'def bar():', '    pass');
    const s1 = detect(initial, 'python').symbols;
    const s2 = detect(renamed, 'python').symbols;

    const d = setFavorite(emptyStore(), { file: F, path: 'foo', kind: 'function' }, true, 0, now);
    const d2 = reconcileFile(d, F, s2, new Set(collectSymbolKeys(s1)));
    assert.strictEqual(findMark(d2, { file: F, path: 'foo', kind: 'function' }), undefined);
    assert.ok(findMark(d2, { file: F, path: 'fooNew', kind: 'function' })?.favorite);

    const d3 = reconcileFile(d2, F, s1, new Set(collectSymbolKeys(s2)));
    assert.strictEqual(findMark(d3, { file: F, path: 'fooNew', kind: 'function' }), undefined);
    assert.ok(findMark(d3, { file: F, path: 'foo', kind: 'function' })?.favorite);

    const clsBefore = detect(original, 'python').symbols;
    const clsAfter = detect(original.replace('class ArticleView', 'class Article'), 'python').symbols;
    const dCls = reconcileFile(marked(), F, clsAfter, new Set(collectSymbolKeys(clsBefore)));
    assert.ok(findMark(dCls, { file: F, path: 'Article.get', kind: 'method' })?.favorite);
  });
});

describe('先前偵測函式紀錄（SymbolHistory）', () => {
  function makeState(): SymbolHistoryState & { store: Map<string, unknown>; writes: number } {
    const store = new Map<string, unknown>();
    const state = {
      store,
      writes: 0,
      get<T>(k: string): T | undefined {
        return store.get(k) as T | undefined;
      },
      async update(k: string, v: unknown): Promise<void> {
        state.writes++;
        if (v === undefined) {
          store.delete(k);
        } else {
          store.set(k, v);
        }
      },
    };
    return state;
  }

  it('延後寫入、flush 後可由新實例讀回；相同清單不重複寫入；空清單不覆蓋既有紀錄', async () => {
    const state = makeState();
    const h1 = new SymbolHistory(state, { persistDelayMs: 5000 });
    const syms = detect(lines('def foo():', '    pass', 'def bar():', '    pass'), 'python').symbols;

    h1.record('file:///a.py', syms);
    assert.strictEqual(state.writes, 0);
    await h1.flush();
    assert.strictEqual(state.writes, 1);

    h1.record('file:///a.py', syms);
    await h1.flush();
    assert.strictEqual(state.writes, 1);

    h1.record('file:///a.py', []);
    assert.ok(h1.get('file:///a.py')?.has('function\u0000foo'));
    assert.ok(h1.get('file:///a.py')?.has('function\u0000bar'));

    const h2 = new SymbolHistory(state);
    assert.ok(h2.get('file:///a.py')?.has('function\u0000foo'));
    assert.ok(h2.get('file:///a.py')?.has('function\u0000bar'));
    h1.dispose();
    h2.dispose();
  });

  const fn = (name: string, ...body: string[]) => [`def ${name}():`, ...body.map((b) => `    ${b}`), ''];
  const foo = fn('foo', 'return 1');
  const bar = fn('bar', 'total = 2', 'return total');
  const baz = fn('baz', 'return 3');
  const KEY = 'file:///a.py';

  function play(...steps: string[][][]): string | undefined {
    const h = new SymbolHistory(makeState(), { persistDelayMs: 5000 });
    let d = setFavorite(emptyStore(), { file: F, path: 'foo', kind: 'function' }, true, 0, now);
    for (const step of steps) {
      const symbols = detect(step.flat().join('\n'), 'python').symbols;
      d = reconcileFile(d, F, symbols, h.get(KEY));
      h.record(KEY, symbols);
    }
    h.dispose();
    return d.symbols[0]?.path;
  }

  it('剪下既有函式，隔一段時間再貼到被刪函式的位置：書籤不會轉給貼上的函式', () => {
    assert.strictEqual(play([foo, bar, baz], [foo, baz], [bar, baz]), 'foo');
    assert.strictEqual(play([foo, bar, baz], [foo, baz], [baz], [bar, baz]), 'foo');
    assert.strictEqual(play([foo, bar, baz], [foo, baz], [bar, baz], [foo, bar, baz]), 'foo');
  });

  it('刪掉舊函式後把另一個函式改成同樣的名稱：書籤照常跟著改名', () => {
    assert.strictEqual(play([foo, bar, baz], [foo, baz], [fn('bar', 'return 1'), baz]), 'bar');
    assert.strictEqual(play([foo, bar, baz], [foo, fn('barOld', 'total = 2', 'return total'), baz], [fn('bar', 'return 1'), baz]), 'bar');
  });

  it('改名後再改回來、改名途中名稱暫時空白，書籤都跟得上', () => {
    assert.strictEqual(play([foo, bar], [fn('fooNew', 'return 1'), bar], [foo, bar]), 'foo');
    assert.strictEqual(play([foo, bar], [fn('', 'return 1'), bar], [fn('fooNew', 'return 1'), bar], [foo, bar]), 'foo');
    assert.strictEqual(play([foo, bar], [fn('fooNew', 'return fooNew()'), bar], [fn('foo', 'return foo()'), bar]), 'foo');
  });

  it('檔案不再有函式書籤時由 prune 移除；超過檔案數與總量上限時淘汰最舊紀錄', async () => {
    const state = makeState();
    const h = new SymbolHistory(state, { maxFiles: 2, maxTotalEntries: 3, persistDelayMs: 5000 });
    const f1 = detect('def a():\n    pass\ndef b():\n    pass\n', 'python').symbols;
    const f2 = detect('def c():\n    pass\n', 'python').symbols;
    const f3 = detect('def d():\n    pass\ndef e():\n    pass\n', 'python').symbols;

    h.record('file:///1.py', f1);
    h.record('file:///2.py', f2);
    assert.strictEqual(h.size, 2);
    assert.strictEqual(h.entryCount, 3);

    h.record('file:///3.py', f3);
    assert.strictEqual(h.get('file:///1.py'), undefined);
    assert.ok(h.get('file:///2.py'));
    assert.ok(h.get('file:///3.py'));
    assert.strictEqual(h.size, 2);
    assert.strictEqual(h.entryCount, 3);

    h.prune((k) => k === 'file:///3.py');
    assert.strictEqual(h.get('file:///2.py'), undefined);
    assert.ok(h.get('file:///3.py'));
    await h.flush();
    assert.deepStrictEqual(Object.keys((state.store.get('symbolHistory:v1') ?? {}) as Record<string, unknown>), ['file:///3.py']);
    h.dispose();
  });
});
