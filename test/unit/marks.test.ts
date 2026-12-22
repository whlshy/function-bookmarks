import * as assert from 'assert';
import {
  addBookmark,
  dedupeStoreNumbers,
  emptyStore,
  favorites,
  findMark,
  hasStoreData,
  MarkKey,
  mergeStoreData,
  parseStore,
  renamePath,
  serializeStore,
  setAlias,
  setFavorite,
  setNote,
  setSymbolExtras,
  setTagColor,
  setTags,
  StoreData,
  updateLine,
} from '../../src/storage/marks';
import { getStoreIndex } from '../../src/storage/storeIndex';

const key: MarkKey = { file: 'app/views.py', path: 'ArticleView.get', kind: 'method' };
const now = new Date('2026-11-19T00:00:00Z');

describe('收藏與自訂名稱資料', () => {
  it('加入、取消收藏；取消後沒有其他標記就移除；重新加入視為新的建立時間', () => {
    let d = setFavorite(emptyStore(), key, true, 11, now);
    assert.deepStrictEqual(findMark(d, key), { ...key, favorite: true, addedAt: now.toISOString(), line: 11 });
    d = setFavorite(d, key, false);
    assert.strictEqual(d.symbols.length, 0);

    const later = new Date('2026-11-27T06:00:00Z');
    d = setAlias(setFavorite(emptyStore(), key, true, 11, now), key, '文章', 'get');
    d = setFavorite(d, key, false);
    assert.strictEqual(findMark(d, key)?.addedAt, undefined);
    d = setFavorite(d, key, true, 11, later);
    assert.strictEqual(findMark(d, key)?.addedAt, later.toISOString());

    const legacy = parseStore(JSON.stringify({ version: 1, symbols: [{ ...key, favorite: true, line: 5 }] }))!;
    assert.strictEqual(findMark(legacy, key)?.addedAt, undefined);
    assert.strictEqual(findMark(setFavorite(legacy, key, true, 6, later), key)?.addedAt, undefined);
  });

  it('自訂名稱：空白或與原名相同視為清除', () => {
    let d = setAlias(emptyStore(), key, '  文章頁 GET ', 'get');
    assert.strictEqual(findMark(d, key)?.alias, '文章頁 GET');
    d = setAlias(d, key, 'get', 'get');
    assert.strictEqual(findMark(d, key), undefined);
    d = setAlias(setAlias(d, key, 'x', 'get'), key, '', 'get');
    assert.strictEqual(findMark(d, key), undefined);
  });

  it('收藏與自訂名稱可同時存在，取消其中一個不影響另一個', () => {
    let d = setAlias(setFavorite(emptyStore(), key, true, 1, now), key, '文章', 'get');
    d = setFavorite(d, key, false);
    assert.deepStrictEqual(findMark(d, key), { ...key, alias: '文章', line: 1 });
  });

  it('備註：保留多行與內部縮排，去掉頭尾空行；清空即移除', () => {
    let d = setNote(emptyStore(), key, '\r\n\n第一行\r\n  - 縮排項目\n\n', 11);
    assert.strictEqual(findMark(d, key)?.note, '第一行\n  - 縮排項目');
    assert.strictEqual(findMark(d, key)?.line, 11);
    d = setNote(d, key, '   \n  ');
    assert.strictEqual(findMark(d, key), undefined);
  });

  it('備註可與收藏、自訂名稱並存，並能存檔再讀回', () => {
    let d = setFavorite(emptyStore(), key, true, 1, now);
    d = setNote(setAlias(d, key, '文章', 'get'), key, 'a\nb');
    const back = parseStore(serializeStore(d));
    assert.deepStrictEqual(findMark(back!, key), { ...key, favorite: true, alias: '文章', note: 'a\nb', line: 1, addedAt: now.toISOString() });
    assert.strictEqual(findMark(setFavorite(d, key, false), key)?.note, 'a\nb');
  });

  it('同名但種類不同視為不同項目', () => {
    const d = setFavorite(setFavorite(emptyStore(), key, true), { ...key, kind: 'function' }, true);
    assert.strictEqual(favorites(d).length, 2);
  });

  it('updateLine：沒有變化時回傳同一個物件', () => {
    const d = setFavorite(emptyStore(), key, true, 5);
    assert.strictEqual(updateLine(d, key, 5), d);
    assert.strictEqual(findMark(updateLine(d, key, 9), key)?.line, 9);
    assert.strictEqual(updateLine(d, { ...key, path: 'nope' }, 1), d);
  });

  it('檔案與資料夾改名', () => {
    let d = setFavorite(emptyStore(), key, true);
    d = setFavorite(d, { file: 'app/templates/a.html', path: 'content', kind: 'block' }, true);
    d = setFavorite(d, { file: 'application/x.py', path: 'f', kind: 'function' }, true);
    const r = renamePath(d, 'app', 'core');
    assert.deepStrictEqual(r.symbols.map((m) => m.file).sort(), ['application/x.py', 'core/templates/a.html', 'core/views.py']);
    assert.strictEqual(renamePath(d, 'nope', 'x'), d);
  });

  it('序列化後排序穩定，可再解析回來', () => {
    let d = setFavorite(emptyStore(), { file: 'b.py', path: 'z', kind: 'function' }, true, 1, now);
    d = setFavorite(d, { file: 'a.py', path: 'y', kind: 'function' }, true, 2, now);
    const text = serializeStore(d);
    assert.ok(text.indexOf('a.py') < text.indexOf('b.py'));
    assert.deepStrictEqual(parseStore(text)?.symbols.length, 2);
    assert.strictEqual(serializeStore(parseStore(text)!), text);
  });

  it('解析時略過格式錯誤的項目；JSON 壞掉回傳 undefined', () => {
    const d = parseStore(
      JSON.stringify({
        version: 1,
        symbols: [{ file: 'a.py', path: 'f', kind: 'function', favorite: true }, { file: 1 }, { file: 'a.py', path: 'g', kind: 'weird', favorite: true }, null],
      }),
    );
    assert.strictEqual(d?.symbols.length, 1);
    assert.strictEqual(parseStore('{oops'), undefined);
    assert.deepStrictEqual(parseStore('{}'), emptyStore());
  });

  it('書籤檔開頭有 BOM（記事本、PowerShell 存檔）也能讀', () => {
    const text = JSON.stringify({ version: 1, symbols: [], bookmarks: [{ id: 'a', file: 'x.ts', line: 3 }] });
    assert.strictEqual(parseStore(`﻿${text}`)?.bookmarks.length, 1);
  });

  it('mergeStoreData：合併不同書籤、號碼衝突拿掉來源端、tagColors 以 target 為主、同 id 行號書籤補缺欄位', () => {
    assert.strictEqual(hasStoreData(emptyStore()), false);
    let target = setFavorite(emptyStore(), key, true, 1, now);
    target = setAlias(target, key, 'target別名', 'get');
    target = setSymbolExtras(target, key, { number: 1 });
    target = addBookmark(target, {
      id: 'b1',
      file: 'app/views.py',
      line: 5,
      label: 'target行',
      tags: ['t1'],
      number: 2,
      anchor: { text: 'target_code()', before: [], after: [] },
      createdAt: '2026-11-01T00:00:00Z',
    });
    target = setTagColor(target, 'todo', 'blue');

    let source = setFavorite(emptyStore(), key, true, 9, new Date('2026-12-01T00:00:00Z'));
    source = setAlias(source, key, 'source別名', 'get');
    const key2: MarkKey = { file: 'app/views.py', path: 'index', kind: 'function' };
    source = setSymbolExtras(setFavorite(source, key2, true, 0, now), key2, { number: 1 });
    source = addBookmark(source, {
      id: 'b1',
      file: 'app/views.py',
      line: 99,
      label: 'source行',
      note: '同 id 補備註',
      color: 'red',
      tags: ['t1', 't2'],
      number: 5,
      anchor: { text: 'source_code()', before: [], after: [] },
      createdAt: '2026-12-01T00:00:00Z',
    });
    source = addBookmark(source, { id: 'b3', file: 'app/views.py', line: 10, label: 'source新行', number: 3 });
    source = setTagColor(setTagColor(source, 'todo', 'red'), 'auth', 'green');

    const merged = mergeStoreData(target, source);
    assert.strictEqual(hasStoreData(merged), true);
    assert.strictEqual(findMark(merged, key)?.alias, 'target別名', 'target 已有的別名不被覆蓋');
    assert.strictEqual(findMark(merged, key)?.number, 1);
    assert.strictEqual(findMark(merged, key)?.line, 1);
    assert.strictEqual(findMark(merged, key2)?.favorite, true, '補進 target 沒有的函式書籤');
    assert.strictEqual(findMark(merged, key2)?.number, undefined, '衝突號碼清掉來源端');

    assert.deepStrictEqual(merged.bookmarks.map((b) => b.id), ['b1', 'b3']);
    const b1 = merged.bookmarks.find((b) => b.id === 'b1')!;
    assert.strictEqual(b1.line, 5, '同 id 保留 target 行號');
    assert.strictEqual(b1.label, 'target行', 'target 已有的 label 不動');
    assert.strictEqual(b1.note, '同 id 補備註', 'target 缺的 note 從 source 補上');
    assert.strictEqual(b1.color, 'red', 'target 缺的 color 從 source 補上');
    assert.deepStrictEqual(b1.tags, ['t1', 't2'], 'tags 取聯集並去重');
    assert.strictEqual(b1.number, 2, 'target 已有的號碼不動');
    assert.strictEqual(b1.anchor?.text, 'target_code()', 'anchor 一律用 target 的');
    assert.strictEqual(b1.createdAt, '2026-11-01T00:00:00Z', 'createdAt 一律用 target 的');
    assert.strictEqual(merged.bookmarks.find((b) => b.id === 'b3')?.number, 3, '不衝突的號碼保留');
    assert.deepStrictEqual(merged.tagColors, { todo: 'blue', auth: 'green' });
  });

  it('mergeStoreData（問題 1）：target 只有別名、source 是函式書籤＋備註時，合併後保留別名並補上收藏與備註', () => {
    const srcTime = new Date('2026-12-02T08:00:00Z');
    const target = setAlias(emptyStore(), key, '文章頁 GET', 'get');
    let source = setFavorite(emptyStore(), key, true, 12, srcTime);
    source = setNote(source, key, '來源備註');
    source = setTags(source, key, ['api', 'auth']);
    source = setSymbolExtras(source, key, { number: 4, color: 'green' });

    const merged = mergeStoreData(target, source);
    const mark = findMark(merged, key)!;
    assert.strictEqual(mark.favorite, true);
    assert.strictEqual(mark.addedAt, srcTime.toISOString());
    assert.strictEqual(mark.alias, '文章頁 GET');
    assert.strictEqual(mark.note, '來源備註');
    assert.deepStrictEqual(mark.tags, ['api', 'auth']);
    assert.strictEqual(mark.number, 4);
    assert.strictEqual(mark.color, 'green');
    assert.strictEqual(mark.line, 12);
  });

  it('mergeStoreData（問題 2）：兩邊都是函式書籤，target 有別名、source 有備註與標籤時全部保留且標籤依 target 順序聯集', () => {
    let target = setFavorite(emptyStore(), key, true, 0, now);
    target = setAlias(target, key, '自訂名稱', 'get');
    target = setTags(target, key, ['core', 'api']);

    let source = setFavorite(emptyStore(), key, true, 20, new Date('2026-12-03T00:00:00Z'));
    source = setNote(source, key, '詳細說明');
    source = setTags(source, key, ['api', 'review', 'core']);
    source = setSymbolExtras(source, key, { number: 5, color: 'purple' });

    const merged = mergeStoreData(target, source, [5]);
    const mark = findMark(merged, key)!;
    assert.strictEqual(mark.favorite, true);
    assert.strictEqual(mark.addedAt, now.toISOString(), 'target 原本就是 favorite 時保留原本的 addedAt');
    assert.strictEqual(mark.alias, '自訂名稱');
    assert.strictEqual(mark.note, '詳細說明');
    assert.deepStrictEqual(mark.tags, ['core', 'api', 'review']);
    assert.strictEqual(mark.color, 'purple');
    assert.strictEqual(mark.number, undefined, '號碼已被 extraUsedNumbers 佔用時不帶入');
    assert.strictEqual(mark.line, 0, 'target line 為 0 視為已有，不被覆蓋');
  });

  it('mergeStoreData（問題 3）：同行不同 id 補缺欄位；不同分支專屬的同行書籤皆保留；不限分支與分支專屬視為同一筆', () => {
    let target = addBookmark(emptyStore(), {
      id: 't-same',
      file: 'app/views.py',
      line: 5,
      label: '主線書籤',
      tags: ['a'],
      scope: 'branch',
      homeBranch: 'feat-a',
      status: 'lost',
      positions: { main: { line: 3 } },
      createdAt: '2026-11-01T00:00:00Z',
    });
    target = addBookmark(target, {
      id: 't-br-a',
      file: 'app/views.py',
      line: 15,
      label: '分支 A 書籤',
      scope: 'branch',
      homeBranch: 'feat-a',
    });

    let source = addBookmark(emptyStore(), {
      id: 's-same-1',
      file: 'app/views.py',
      line: 5,
      note: '來自 source 的備註',
      tags: ['b', 'a'],
      number: 6,
      scope: 'branch',
      homeBranch: 'feat-a',
      createdAt: '2026-12-01T00:00:00Z',
    });
    source = addBookmark(source, {
      id: 's-same-2',
      file: 'app/views.py',
      line: 5,
      color: 'orange',
      tags: ['c'],
      note: '不應蓋掉前面補上的備註',
    });
    source = addBookmark(source, {
      id: 's-br-b',
      file: 'app/views.py',
      line: 15,
      label: '分支 B 書籤',
      scope: 'branch',
      homeBranch: 'feat-b',
      number: 6,
    });
    source = addBookmark(source, {
      id: 's-foreign',
      file: 'app/views.py',
      line: 5,
      label: '同事書籤',
      source: { author: 'alex', importId: 'i1', originalId: 'o1', importedAt: '2026-12-01T00:00:00Z' },
    });

    const merged = mergeStoreData(target, source);
    assert.deepStrictEqual(merged.bookmarks.map((b) => b.id), ['t-same', 't-br-a', 's-br-b', 's-foreign']);

    const sameBm = merged.bookmarks.find((b) => b.id === 't-same')!;
    assert.strictEqual(sameBm.label, '主線書籤');
    assert.strictEqual(sameBm.note, '來自 source 的備註');
    assert.strictEqual(sameBm.color, 'orange');
    assert.deepStrictEqual(sameBm.tags, ['a', 'b', 'c']);
    assert.strictEqual(sameBm.number, 6);
    assert.strictEqual(sameBm.scope, 'branch');
    assert.strictEqual(sameBm.homeBranch, 'feat-a');
    assert.strictEqual(sameBm.status, 'lost');
    assert.deepStrictEqual(sameBm.positions, { main: { line: 3 } });
    assert.strictEqual(sameBm.createdAt, '2026-11-01T00:00:00Z');

    assert.strictEqual(merged.bookmarks.find((b) => b.id === 's-br-b')?.number, undefined, '已被補進 target 的 6 號不可重複給後面的書籤');
  });

  it('mergeStoreData：不改動傳入物件、無需補欄位時沿用原物件，且非 favorite 時不帶入 tags／number／color', () => {
    const unchangedSym = { ...key, favorite: true, alias: '原名', note: '原備註', tags: ['x'], number: 1, color: 'blue', line: 2, addedAt: now.toISOString() };
    const keyNonFav: MarkKey = { file: 'app/views.py', path: 'helper', kind: 'function' };
    const keyNewNonFav: MarkKey = { file: 'app/views.py', path: 'other', kind: 'function' };
    const unchangedBm = { id: 'keep-ref', file: 'app/views.py', line: 3, label: '已齊全', note: '備註', color: 'green', tags: ['k'], number: 2 };

    const target: StoreData = {
      version: 1,
      symbols: [unchangedSym, { ...keyNonFav, alias: '非收藏別名' }],
      bookmarks: [unchangedBm, { id: 'bm-mut', file: 'app/views.py', line: 8, tags: ['t1'] }],
    };
    const source: StoreData = {
      version: 1,
      symbols: [
        { ...key, favorite: true, alias: '別名2', note: '備註2', tags: ['x'], number: 9, color: 'red', line: 99 },
        { ...keyNonFav, note: '補備註', tags: ['should-drop'], number: 3, color: 'red' },
        { ...keyNewNonFav, alias: '新增非收藏', tags: ['drop2'], number: 4, color: 'yellow', addedAt: now.toISOString() },
      ],
      bookmarks: [
        { id: 'keep-ref', file: 'app/views.py', line: 3, label: '其他', note: '其他', color: 'red', tags: ['k'], number: 7 },
        { id: 'bm-mut', file: 'app/views.py', line: 8, note: '補上備註', tags: ['t2'], number: 3 },
      ],
    };

    const targetSnapshot = JSON.stringify(target);
    const sourceSnapshot = JSON.stringify(source);

    const merged = mergeStoreData(target, source);
    assert.strictEqual(JSON.stringify(target), targetSnapshot, '不可改動傳入的 target');
    assert.strictEqual(JSON.stringify(source), sourceSnapshot, '不可改動傳入的 source');

    assert.strictEqual(findMark(merged, key), unchangedSym, '沒有需要補的欄位時沿用原 symbol 物件');
    assert.strictEqual(merged.bookmarks.find((b) => b.id === 'keep-ref'), unchangedBm, '沒有需要補的欄位時沿用原 bookmark 物件');

    const nonFav = findMark(merged, keyNonFav)!;
    assert.strictEqual(nonFav.alias, '非收藏別名');
    assert.strictEqual(nonFav.note, '補備註');
    assert.strictEqual(nonFav.favorite, undefined);
    assert.strictEqual(nonFav.tags, undefined, '非 favorite 不帶入 tags');
    assert.strictEqual(nonFav.number, undefined, '非 favorite 不帶入 number');
    assert.strictEqual(nonFav.color, undefined, '非 favorite 不帶入 color');

    const newNonFav = findMark(merged, keyNewNonFav)!;
    assert.strictEqual(newNonFav.alias, '新增非收藏');
    assert.strictEqual(newNonFav.tags, undefined);
    assert.strictEqual(newNonFav.number, undefined);
    assert.strictEqual(newNonFav.color, undefined);
    assert.strictEqual(newNonFav.addedAt, undefined);

    const bmMut = merged.bookmarks.find((b) => b.id === 'bm-mut')!;
    assert.strictEqual(bmMut.note, '補上備註');
    assert.deepStrictEqual(bmMut.tags, ['t1', 't2']);
    assert.strictEqual(bmMut.number, 3);
  });

  it('dedupeStoreNumbers 與 mergeStoreData：去除內部重複與跨資料夾衝突號碼（CR-11）', () => {
    const key2: MarkKey = { file: 'app/views.py', path: 'index', kind: 'function' };
    let data = setSymbolExtras(setFavorite(emptyStore(), key, true, 1, now), key, { number: 1 });
    data = setSymbolExtras(setFavorite(data, key2, true, 0, now), key2, { number: 2 });
    data = addBookmark(data, { id: 'b1', file: 'app/views.py', line: 5, number: 1 });
    data = addBookmark(data, { id: 'b2', file: 'app/views.py', line: 8, number: 3 });
    data = addBookmark(data, { id: 'b3', file: 'app/views.py', line: 10, number: 4 });

    const deduped = dedupeStoreNumbers(data, [3]);
    assert.strictEqual(findMark(deduped, key)?.number, 1);
    assert.strictEqual(findMark(deduped, key2)?.number, 2);
    assert.strictEqual(deduped.bookmarks.find((b) => b.id === 'b1')?.number, undefined, '檔案內部重複的 1 號應清掉');
    assert.strictEqual(deduped.bookmarks.find((b) => b.id === 'b2')?.number, undefined, '與其他資料夾衝突的 3 號應清掉');
    assert.strictEqual(deduped.bookmarks.find((b) => b.id === 'b3')?.number, 4, '不衝突的 4 號保留');

    const merged = mergeStoreData(emptyStore(), data, [1, 3]);
    assert.strictEqual(findMark(merged, key)?.number, undefined, 'merge 避開其他資料夾已佔用的 1 號');
    assert.strictEqual(findMark(merged, key2)?.number, 2);
    assert.strictEqual(merged.bookmarks.find((b) => b.id === 'b2')?.number, undefined, 'merge 避開其他資料夾已佔用的 3 號');
    assert.strictEqual(merged.bookmarks.find((b) => b.id === 'b3')?.number, 4);
  });

  it('StoreIndex：依檔案建立書籤排序索引、函式鍵查詢與上層資料夾集合，且不讓呼叫端污染快取', () => {
    let d = addBookmark(emptyStore(), { id: 'b2', file: 'src/a/x.ts', line: 20 });
    d = addBookmark(d, { id: 'b1', file: 'src/a/x.ts', line: 5 });
    d = addBookmark(d, { id: 'b3', file: 'src/b/y.ts', line: 1 });
    d = setFavorite(d, { file: 'src/a/nested/z.ts', path: 'Cls.run', kind: 'method' }, true, 3, now);
    d = setAlias(d, { file: 'src/c/onlyAlias.ts', path: 'helper', kind: 'function' }, '輔助', 'helper', 0);

    const idx = getStoreIndex(d);
    assert.strictEqual(getStoreIndex(d), idx);
    assert.deepStrictEqual(idx.bookmarksByFile.get('src/a/x.ts')?.map((b) => b.id), ['b1', 'b2']);
    assert.ok(idx.symbolsByFile.has('src/c/onlyAlias.ts'));
    assert.strictEqual(idx.favoriteFiles.has('src/a/nested/z.ts'), true);
    assert.strictEqual(idx.favoriteFiles.has('src/c/onlyAlias.ts'), false);
    assert.deepStrictEqual([...idx.favoriteDirs].sort(), ['src', 'src/a', 'src/a/nested']);
    assert.strictEqual(findMark(d, { file: 'src/a/nested/z.ts', path: 'Cls.run', kind: 'method' })?.favorite, true);

    const favList = favorites(d);
    favList.pop();
    assert.strictEqual(favorites(d).length, 1);

    const next = addBookmark(d, { id: 'b4', file: 'src/a/x.ts', line: 1 });
    assert.notStrictEqual(getStoreIndex(next), idx);
    assert.deepStrictEqual(getStoreIndex(next).bookmarksByFile.get('src/a/x.ts')?.map((b) => b.id), ['b4', 'b1', 'b2']);
  });

  it('serializeStore：以固定語系 Collator 穩定排序符號、書籤、positions 與 tagColors', () => {
    let d = setFavorite(emptyStore(), { file: 'src/b.ts', path: 'z', kind: 'function' }, true, 1, now);
    d = setFavorite(d, { file: 'src/A.ts', path: 'a', kind: 'function' }, true, 2, now);
    d = setFavorite(d, { file: 'src/a.ts', path: 'b', kind: 'function' }, true, 3, now);
    d = addBookmark(d, { id: 'bm2', file: 'src/b.ts', line: 10, positions: { zBranch: { line: 1 }, aBranch: { line: 2 } } });
    d = addBookmark(d, { id: 'bm1', file: 'src/a.ts', line: 2 });
    d = setTagColor(setTagColor(d, 'zeta', 'red'), 'alpha', 'blue');

    const parsed = JSON.parse(serializeStore(d));
    assert.deepStrictEqual(
      parsed.symbols.map((s: { file: string }) => s.file),
      ['src/a.ts', 'src/A.ts', 'src/b.ts'],
    );
    assert.deepStrictEqual(
      parsed.bookmarks.map((b: { id: string }) => b.id),
      ['bm1', 'bm2'],
    );
    assert.deepStrictEqual(Object.keys(parsed.bookmarks[1].positions), ['aBranch', 'zBranch']);
    assert.deepStrictEqual(Object.keys(parsed.tagColors), ['alpha', 'zeta']);
  });
});
