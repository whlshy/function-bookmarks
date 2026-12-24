import * as assert from 'assert';
import { BookmarkAnchor, BookmarkSource, BranchPosition, LineBookmark } from '../../src/bookmarks/model';
import { emptyStore, StoreData, SymbolMark } from '../../src/storage/marks';
import { mergeThreeWay } from '../../src/storage/merge3way';

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object') {
    Object.freeze(obj);
    for (const v of Object.values(obj as Record<string, unknown>)) {
      deepFreeze(v);
    }
  }
  return obj;
}

function store(partial: Partial<StoreData> = {}): StoreData {
  return {
    version: 1,
    symbols: partial.symbols ?? [],
    bookmarks: partial.bookmarks ?? [],
    ...(partial.tagColors ? { tagColors: partial.tagColors } : {}),
  };
}

function bm(id: string, overrides: Partial<LineBookmark> = {}): LineBookmark {
  return {
    id,
    file: 'app/views.py',
    line: 5,
    anchor: { text: 'return ok', before: ['a', 'b'], after: ['c', 'd'] },
    ...overrides,
  };
}

function sym(path: string, overrides: Partial<SymbolMark> = {}): SymbolMark {
  return {
    file: 'app/views.py',
    path,
    kind: 'function',
    favorite: true,
    line: 10,
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('三方合併純函式（mergeThreeWay）', () => {
  it('disk 新增的行號書籤直接保留原行號（不被平移），local 新增也保留', () => {
    const base = deepFreeze(store({ bookmarks: [bm('b1', { line: 3 })] }));
    const local = deepFreeze(store({ bookmarks: [bm('b1', { line: 5 }), bm('local-new', { line: 2, label: '本地新增' })] }));
    const disk = deepFreeze(store({ bookmarks: [bm('b1', { line: 3 }), bm('disk-new', { line: 8, label: 'AI 新增' })] }));

    const merged = mergeThreeWay(base, local, disk);
    const byId = new Map(merged.bookmarks.map((b) => [b.id, b]));
    assert.deepStrictEqual([...byId.keys()].sort(), ['b1', 'disk-new', 'local-new']);
    assert.strictEqual(byId.get('b1')?.line, 5, '既有的 b1 保留本地平移後行號');
    assert.strictEqual(byId.get('disk-new')?.line, 8, 'disk 新增的書籤不可被平移');
    assert.strictEqual(byId.get('disk-new')?.label, 'AI 新增');
    assert.strictEqual(byId.get('local-new')?.label, '本地新增');
  });

  it('決定 1：行號書籤位置兩邊都改且值不同時取 disk，且 line／anchor／status 綁成一組一起取', () => {
    const baseAnchor = { text: 'old_line()', before: ['b0', 'b1'], after: ['a0', 'a1'] };
    const localAnchor = { text: 'local_line()', before: ['lb0'], after: ['la0'] };
    const diskAnchor = { text: 'disk_line()', before: ['db0'], after: ['da0'], symbolPath: 'helper', symbolOffset: 2 };

    const base = deepFreeze(store({ bookmarks: [bm('b1', { line: 5, anchor: baseAnchor, status: 'lost', label: '原名' })] }));
    const local = deepFreeze(store({ bookmarks: [bm('b1', { line: 7, anchor: localAnchor, status: 'lost', label: '原名' })] }));
    const disk = deepFreeze(store({ bookmarks: [bm('b1', { line: 12, anchor: diskAnchor, status: undefined, label: '原名' })] }));

    const merged = mergeThreeWay(base, local, disk);
    assert.strictEqual(merged, disk, '結果與 disk 完全相同時應直接回傳 disk');
    const b1 = merged.bookmarks[0];
    assert.strictEqual(b1.line, 12);
    assert.deepStrictEqual(b1.anchor, diskAnchor);
    assert.strictEqual(b1.status, undefined);
  });

  it('一邊改位置（local 平移）、一邊改名稱與備註（disk）→ 兩邊改動都保留', () => {
    const base = deepFreeze(store({ bookmarks: [bm('b1', { line: 5, label: '原名' })] }));
    const local = deepFreeze(store({ bookmarks: [bm('b1', { line: 8, label: '原名' })] }));
    const disk = deepFreeze(store({ bookmarks: [bm('b1', { line: 5, label: 'AI 改名', note: 'AI 備註' })] }));

    const merged = mergeThreeWay(base, local, disk);
    const b1 = merged.bookmarks[0];
    assert.strictEqual(b1.line, 8, '保留本地平移後行號');
    assert.strictEqual(b1.label, 'AI 改名', '保留 disk 改的名稱');
    assert.strictEqual(b1.note, 'AI 備註', '保留 disk 加的備註');
  });

  it('決定 2：base 有、disk 刪掉 → 即使 local 平移或改過欄位仍維持刪除，不復活', () => {
    const base = deepFreeze(store({ bookmarks: [bm('b1', { line: 5 }), bm('b2', { line: 10 })] }));
    const local = deepFreeze(store({ bookmarks: [bm('b1', { line: 7, label: '本地改過' }), bm('b2', { line: 12 })] }));
    const disk = deepFreeze(store({ bookmarks: [bm('b2', { line: 10 })] }));

    const merged = mergeThreeWay(base, local, disk);
    assert.deepStrictEqual(merged.bookmarks.map((b) => b.id), ['b2']);
    assert.strictEqual(merged.bookmarks[0].line, 12);
  });

  it('base 有、local 刪掉：disk 未改時刪除；disk 有改動時以 disk 為準保留', () => {
    const base = deepFreeze(
      store({
        bookmarks: [bm('del-clean', { line: 3, label: '未改' }), bm('del-conflict', { line: 6, label: '原本' })],
      }),
    );
    const local = deepFreeze(store({ bookmarks: [] }));
    const disk = deepFreeze(
      store({
        bookmarks: [bm('del-clean', { line: 3, label: '未改' }), bm('del-conflict', { line: 6, label: 'AI 更新過' })],
      }),
    );

    const merged = mergeThreeWay(base, local, disk);
    assert.deepStrictEqual(
      merged.bookmarks.map((b) => [b.id, b.label]),
      [['del-conflict', 'AI 更新過']],
    );
  });

  it('tags、positions、scope／homeBranch 深度相等比較與衝突取 disk', () => {
    const base = deepFreeze(
      store({
        bookmarks: [
          bm('b1', {
            tags: ['a', 'b'],
            positions: { main: { line: 5 }, dev: { line: 9 } },
            scope: 'branch',
            homeBranch: 'main',
          }),
          bm('b2', { tags: ['x'] }),
        ],
      }),
    );
    const local = deepFreeze(
      store({
        bookmarks: [
          bm('b1', {
            tags: ['a', 'b', 'local-tag'],
            positions: { dev: { line: 9 }, main: { line: 5 } },
            scope: undefined,
            homeBranch: undefined,
          }),
          bm('b2', { tags: ['x', 'local'] }),
        ],
      }),
    );
    const disk = deepFreeze(
      store({
        bookmarks: [
          bm('b1', {
            tags: ['a', 'b'],
            positions: { main: { line: 5 }, dev: { line: 12, status: 'lost' } },
            scope: 'branch',
            homeBranch: 'main',
          }),
          bm('b2', { tags: ['x', 'disk'] }),
        ],
      }),
    );

    const merged = mergeThreeWay(base, local, disk);
    const b1 = merged.bookmarks.find((x) => x.id === 'b1')!;
    const b2 = merged.bookmarks.find((x) => x.id === 'b2')!;
    assert.deepStrictEqual(b1.tags, ['a', 'b', 'local-tag'], 'b1 只有 local 改 tags → 取 local');
    assert.deepStrictEqual(b1.positions, { main: { line: 5 }, dev: { line: 12, status: 'lost' } }, 'b1 只有 disk 改 positions → 取 disk');
    assert.strictEqual(b1.scope, undefined, 'b1 只有 local 解除分支限定 → scope 與 homeBranch 一起清掉');
    assert.strictEqual(b1.homeBranch, undefined);
    assert.deepStrictEqual(b2.tags, ['x', 'disk'], 'b2 兩邊都改 tags → 取 disk');
  });

  it('tagColors 逐 key 三方比較（新增、修改、刪除、衝突取 disk、全空省略欄位）', () => {
    const base = deepFreeze(store({ tagColors: { keep: 'blue', localDel: 'green', diskDel: 'yellow', conflict: 'gray' } }));
    const local = deepFreeze(store({ tagColors: { keep: 'blue', diskDel: 'yellow', conflict: 'purple', localAdd: 'cyan' } }));
    const disk = deepFreeze(store({ tagColors: { keep: 'blue', localDel: 'green', conflict: 'red', diskAdd: 'orange' } }));

    const merged = mergeThreeWay(base, local, disk);
    assert.deepStrictEqual(merged.tagColors, {
      keep: 'blue',
      conflict: 'red',
      localAdd: 'cyan',
      diskAdd: 'orange',
    });

    const cleared = mergeThreeWay(
      deepFreeze(store({ tagColors: { a: 'red' } })),
      deepFreeze(store({ tagColors: { a: 'red' } })),
      deepFreeze(store()),
    );
    assert.strictEqual(cleared.tagColors, undefined);
  });

  it('號碼（1～9）合併後重複：保留 disk 那筆的號碼、拿掉另一筆（含跨行號與函式書籤）', () => {
    const base = deepFreeze(store({ bookmarks: [bm('b1', { line: 1 })], symbols: [sym('fnA')] }));
    const local = deepFreeze(
      store({
        bookmarks: [bm('b1', { line: 1, number: 1 }), bm('b-local', { line: 2, number: 3 })],
        symbols: [sym('fnA', { number: 2 })],
      }),
    );
    const disk = deepFreeze(
      store({
        bookmarks: [bm('b1', { line: 1 }), bm('d1', { line: 8, number: 1 }), bm('d2', { line: 9, number: 2 })],
        symbols: [sym('fnA')],
      }),
    );

    const merged = mergeThreeWay(base, local, disk);
    const byId = new Map(merged.bookmarks.map((b) => [b.id, b]));
    assert.strictEqual(byId.get('d1')?.number, 1, 'disk 的 d1 保留 1 號');
    assert.strictEqual(byId.get('b1')?.number, undefined, '撞號的 local b1 拿掉 1 號');
    assert.strictEqual(byId.get('d2')?.number, 2, 'disk 的 d2 保留 2 號');
    assert.strictEqual(merged.symbols[0].number, undefined, '撞號的 local 函式書籤 fnA 拿掉 2 號');
    assert.strictEqual(byId.get('b-local')?.number, 3, '沒有撞號的 local 3 號保留');
  });

  it('函式標記（symbols）三方合併、favorite 欄位語意與 prune', () => {
    const base = deepFreeze(
      store({
        symbols: [
          sym('fnKeep', { alias: '原別名', tags: ['t1'], number: 1, color: 'red' }),
          sym('fnPrune', { alias: undefined, note: undefined }),
        ],
      }),
    );
    const local = deepFreeze(
      store({
        symbols: [
          sym('fnKeep', { alias: '本地別名', tags: ['t1'], number: 1, color: 'blue', line: 15 }),
          sym('fnPrune', { line: 20 }),
        ],
      }),
    );
    const disk = deepFreeze(
      store({
        symbols: [{ file: 'app/views.py', path: 'fnKeep', kind: 'function', alias: '原別名', line: 10 }],
      }),
    );

    const merged = mergeThreeWay(base, local, disk);
    assert.strictEqual(merged.symbols.length, 1);
    const m = merged.symbols[0];
    assert.strictEqual(m.path, 'fnKeep');
    assert.strictEqual(m.favorite, undefined, 'disk 取消 favorite 生效');
    assert.strictEqual(m.alias, '本地別名', '保留 local 改的別名');
    assert.strictEqual(m.line, 15, '保留 local 更新的行號');
    assert.strictEqual(m.tags, undefined, '非 favorite 不應殘留 tags');
    assert.strictEqual(m.number, undefined, '非 favorite 不應殘留 number');
    assert.strictEqual(m.color, undefined, '非 favorite 不應殘留 color');
    assert.strictEqual(m.addedAt, undefined, '非 favorite 不應殘留 addedAt');

    const pruned = mergeThreeWay(
      deepFreeze(store({ symbols: [sym('onlyFav')] })),
      deepFreeze(store({ symbols: [sym('onlyFav', { line: 99 })] })),
      deepFreeze(store({ symbols: [{ file: 'app/views.py', path: 'onlyFav', kind: 'function', line: 10 }] })),
    );
    assert.deepStrictEqual(pruned.symbols, []);
  });

  it('函式改名（ReconcileWatcher）：local 刪舊 key 加新 key，disk 同時改舊 key 時把改動帶到新 key；disk 刪除時維持刪除', () => {
    const oldSym = sym('old_name', { alias: '原名', line: 10 });
    const base = deepFreeze(store({ symbols: [oldSym] }));
    const local = deepFreeze(store({ symbols: [sym('new_name', { alias: '原名', line: 12 })] }));
    const disk = deepFreeze(store({ symbols: [sym('old_name', { alias: '原名', note: 'AI 備註', tags: ['core'], number: 4, line: 10 })] }));

    const merged = mergeThreeWay(base, local, disk);
    assert.strictEqual(merged.symbols.length, 1, '舊 key 不重複殘留');
    const m = merged.symbols[0];
    assert.strictEqual(m.path, 'new_name', '保留改名後的新 path');
    assert.strictEqual(m.line, 12, '保留 local 更新的行號');
    assert.strictEqual(m.note, 'AI 備註', '帶入 disk 新增的備註');
    assert.deepStrictEqual(m.tags, ['core'], '帶入 disk 新增的標籤');
    assert.strictEqual(m.number, 4, '帶入 disk 新增的號碼');

    const deletedOnDisk = mergeThreeWay(base, local, deepFreeze(emptyStore()));
    assert.deepStrictEqual(deletedOnDisk.symbols, []);
  });

  it('函式搬進類別（種類也跟著變）時，disk 同時加的備註帶到新的書籤；disk 刪除時維持刪除', () => {
    const base = deepFreeze(store({ symbols: [sym('total', { line: 0, number: 2 })] }));
    const local = deepFreeze(store({ symbols: [sym('Cart.total', { kind: 'method', line: 1, number: 2 })] }));
    const disk = deepFreeze(store({ symbols: [sym('total', { line: 0, number: 2, note: 'CLI 的備註' })] }));
    assert.deepStrictEqual(
      mergeThreeWay(base, local, disk).symbols.map(({ path, kind, line, number, note }) => ({ path, kind, line, number, note })),
      [{ path: 'Cart.total', kind: 'method', line: 1, number: 2, note: 'CLI 的備註' }],
    );
    assert.deepStrictEqual(mergeThreeWay(base, local, deepFreeze(emptyStore())).symbols, []);
    const renamed = deepFreeze(store({ symbols: [sym('Cart.total', { kind: 'method', line: 1, number: 2, alias: '總計' })] }));
    assert.deepStrictEqual(
      mergeThreeWay(base, renamed, disk).symbols.map(({ path, alias, number, note }) => ({ path, alias, number, note })),
      [{ path: 'Cart.total', alias: '總計', number: 2, note: 'CLI 的備註' }],
    );
  });

  it('以前的版本把運算子記成不含符號的名稱：名稱與種類更新時，disk 同時加的備註帶到新的書籤', () => {
    const base = deepFreeze(store({ symbols: [sym('operator', { line: 1 })] }));
    const local = deepFreeze(store({ symbols: [sym('Hash.operator()', { kind: 'method', line: 1 })] }));
    const disk = deepFreeze(store({ symbols: [sym('operator', { line: 1, note: 'CLI 的備註' })] }));
    assert.deepStrictEqual(mergeThreeWay(base, local, disk).symbols.map((m) => `${m.kind} ${m.path} ${m.note}`), ['method Hash.operator() CLI 的備註']);
    const addedAt = '2026-11-20T00:00:00.000Z';
    const renamed = mergeThreeWay(
      deepFreeze(store({ symbols: [sym('operator', { line: 1, addedAt })] })),
      deepFreeze(store({ symbols: [sym('Hash.operator()', { kind: 'method', line: 1, addedAt, alias: '呼叫' })] })),
      deepFreeze(store({ symbols: [sym('operator', { line: 1, addedAt, note: 'CLI 的備註' })] })),
    );
    assert.deepStrictEqual(renamed.symbols.map((m) => `${m.path} ${m.alias} ${m.note}`), ['Hash.operator() 呼叫 CLI 的備註']);
    const both = mergeThreeWay(
      deepFreeze(store({ symbols: [sym('operator', { line: 1 }), sym('foo', { line: 5 })] })),
      deepFreeze(store({ symbols: [sym('Hash.operator()', { kind: 'method', line: 1 }), sym('bar', { line: 5 })] })),
      deepFreeze(store({ symbols: [sym('operator', { line: 1, note: 'A' }), sym('foo', { line: 5, note: 'B' })] })),
    );
    assert.deepStrictEqual(both.symbols.map((m) => `${m.kind} ${m.path} ${m.note}`).sort(), ['function bar B', 'method Hash.operator() A']);
  });

  it('同時有好幾個函式搬動、設定又都相同時，依名稱配對；種類不相容的不配對', () => {
    const base = deepFreeze(store({ symbols: [sym('a', { line: 0 }), sym('b', { line: 5 })] }));
    const local = deepFreeze(store({ symbols: [sym('Cart.a', { kind: 'method', line: 1 }), sym('Cart.b', { kind: 'method', line: 6 })] }));
    const disk = deepFreeze(store({ symbols: [sym('a', { line: 0, note: 'A' }), sym('b', { line: 5, note: 'B' })] }));
    assert.deepStrictEqual(mergeThreeWay(base, local, disk).symbols.map((m) => `${m.kind} ${m.path} ${m.note}`), ['method Cart.a A', 'method Cart.b B']);
    const replaced = mergeThreeWay(
      deepFreeze(store({ symbols: [sym('Item', { line: 0 })] })),
      deepFreeze(store({ symbols: [sym('Item', { kind: 'class', line: 0 })] })),
      deepFreeze(store({ symbols: [sym('Item', { line: 0, note: 'CLI 的備註' })] })),
    );
    assert.deepStrictEqual(replaced.symbols.map((m) => `${m.kind} ${m.path} ${m.note}`), ['function Item CLI 的備註', 'class Item undefined']);
  });

  it('不修改任何輸入物件，且合併結果與 disk 相同時直接回傳 disk', () => {
    const base = deepFreeze(store({ bookmarks: [bm('b1', { line: 1 })] }));
    const local = deepFreeze(store({ bookmarks: [bm('b1', { line: 1 })] }));
    const disk = deepFreeze(store({ bookmarks: [bm('b1', { line: 1, label: 'AI 改的' }), bm('b2', { line: 9 })] }));

    const merged = mergeThreeWay(base, local, disk);
    assert.strictEqual(merged, disk);
  });

  it('所有欄位都會帶進合併結果（書籤型別新增欄位時這裡會型別檢查失敗，提醒一併更新 merge3way 的複製與比較）', () => {
    const fullAnchor: Required<BookmarkAnchor> = {
      text: 'return ok',
      before: ['a', 'b'],
      after: ['c', 'd'],
      symbolPath: 'index',
      symbolOffset: 2,
    };
    const fullBranchPos: Required<BranchPosition> = {
      line: 9,
      status: 'notOnBranch',
    };
    const fullSource: Required<BookmarkSource> = {
      author: 'alex',
      importId: 'imp1',
      originalId: 'orig1',
      importedAt: '2026-01-01T00:00:00.000Z',
    };
    const fullBm: Required<LineBookmark> = {
      id: 'full',
      file: 'app/views.py',
      line: 5,
      label: '名稱',
      tags: ['auth', 'review'],
      note: '備註',
      anchor: fullAnchor,
      status: 'lost',
      positions: { main: { line: 3 }, dev: fullBranchPos },
      scope: 'branch',
      homeBranch: 'main',
      source: fullSource,
      symbol: { path: 'index', kind: 'function' },
      number: 1,
      color: 'orange',
      createdAt: '2026-01-02T00:00:00.000Z',
    };
    const fullSym: Required<SymbolMark> = {
      file: 'app/views.py',
      path: 'index',
      kind: 'function',
      favorite: true,
      alias: '首頁',
      note: '函式備註',
      tags: ['entry'],
      number: 2,
      color: 'blue',
      line: 10,
      addedAt: '2026-01-03T00:00:00.000Z',
    };
    const localOnlyBm: Required<LineBookmark> = {
      ...fullBm,
      id: 'local-only-full',
      line: 20,
      label: '僅本地完整書籤',
      number: 3,
      anchor: { ...fullAnchor, text: 'local_only()', symbolPath: 'localFn', symbolOffset: 1 },
      positions: { main: { line: 18 }, dev: { ...fullBranchPos, line: 22 } },
    };
    const localOnlySym: Required<SymbolMark> = {
      ...fullSym,
      path: 'localFn',
      alias: '僅本地函式',
      number: 4,
      line: 25,
    };
    const diskOnlyBm: Required<LineBookmark> = {
      ...fullBm,
      id: 'disk-only-full',
      line: 30,
      label: '僅磁碟完整書籤',
      number: 5,
      anchor: { ...fullAnchor, text: 'disk_only()', symbolPath: 'diskFn', symbolOffset: 3 },
      positions: { main: { line: 28 }, dev: { ...fullBranchPos, line: 32 } },
    };
    const diskOnlySym: Required<SymbolMark> = {
      ...fullSym,
      path: 'diskFn',
      alias: '僅磁碟函式',
      number: 6,
      line: 35,
    };

    const base = deepFreeze(store({ bookmarks: [fullBm], symbols: [fullSym], tagColors: { auth: 'red' } }));
    const local = deepFreeze(
      store({
        bookmarks: [{ ...fullBm, line: 7 }, localOnlyBm],
        symbols: [{ ...fullSym, line: 12 }, localOnlySym],
        tagColors: { auth: 'red' },
      }),
    );
    const disk = deepFreeze(
      store({
        bookmarks: [{ ...fullBm, label: 'AI 改名' }, diskOnlyBm],
        symbols: [{ ...fullSym, note: 'AI 備註' }, diskOnlySym],
        tagColors: { auth: 'red' },
      }),
    );
    const merged = mergeThreeWay(base, local, disk);
    assert.deepStrictEqual(merged.bookmarks, [{ ...fullBm, line: 7, label: 'AI 改名' }, diskOnlyBm, localOnlyBm]);
    assert.deepStrictEqual(merged.symbols, [{ ...fullSym, line: 12, note: 'AI 備註' }, diskOnlySym, localOnlySym]);
  });
});
