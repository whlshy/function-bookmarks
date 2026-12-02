import * as assert from 'assert';
import { LineBookmark } from '../../src/bookmarks/model';
import {
  batchTotalCount,
  cloneLineBookmark,
  cloneSymbolMark,
  RemovalUndoHistory,
  removedFavorites,
  restoreBookmarksInStore,
  singleRemovedTitle,
  snapshotBookmarks,
  symbolLineKey,
} from '../../src/bookmarks/removalUndoModel';
import { addBookmark, emptyStore, findBookmark, findMark, setFavorite, SymbolMark, unfavoriteFiles } from '../../src/storage/marks';

function sampleLineBookmark(overrides: Partial<LineBookmark> = {}): LineBookmark {
  return {
    id: 'bm-1',
    file: 'app/views.py',
    line: 10,
    label: '檢查點',
    tags: ['auth', 'todo'],
    note: '這裡要確認權限',
    anchor: {
      text: 'if not user.is_authenticated:',
      before: ['def index(request):', '    user = request.user'],
      after: ['    return redirect("/login")', ''],
      symbolPath: 'index',
      symbolOffset: 2,
    },
    status: 'lost',
    positions: {
      main: { line: 10 },
      feature: { line: 12, status: 'lost' },
    },
    scope: 'branch',
    homeBranch: 'main',
    source: {
      author: 'alex.chen',
      importId: 'imp-1',
      originalId: 'orig-1',
      importedAt: '2026-11-28T00:00:00.000Z',
    },
    symbol: { path: 'index', kind: 'function' },
    number: 3,
    color: 'red',
    createdAt: '2026-11-29T10:00:00.000Z',
    ...overrides,
  };
}

function sampleSymbolMark(overrides: Partial<SymbolMark> = {}): SymbolMark {
  return {
    file: 'app/views.py',
    path: 'ArticleView.get',
    kind: 'method',
    favorite: true,
    alias: '讀取文章',
    note: '主要入口',
    tags: ['api', 'v2'],
    number: 5,
    color: 'blue',
    line: 20,
    addedAt: '2026-11-29T11:00:00.000Z',
    ...overrides,
  };
}

describe('移除書籤後的復原純邏輯（removalUndoModel）', () => {
  it('深拷貝行號書籤與函式書籤：修改原物件不影響快照', () => {
    const bm = sampleLineBookmark();
    const bmCopy = cloneLineBookmark(bm);
    bm.tags!.push('mutated');
    bm.anchor!.before.push('x');
    bm.positions!.main.line = 999;
    bm.source!.author = 'other';
    assert.deepStrictEqual(bmCopy.tags, ['auth', 'todo']);
    assert.deepStrictEqual(bmCopy.anchor!.before, ['def index(request):', '    user = request.user']);
    assert.strictEqual(bmCopy.positions!.main.line, 10);
    assert.strictEqual(bmCopy.source!.author, 'alex.chen');

    const sm = sampleSymbolMark();
    const smCopy = cloneSymbolMark(sm);
    sm.tags!.push('mutated');
    assert.deepStrictEqual(smCopy.tags, ['api', 'v2']);
  });

  it('行號書籤原樣放回：保留所有欄位（含 id、備註、標籤、號碼、顏色、錨點、分支範圍與來源）', () => {
    const bm = sampleLineBookmark();
    const usedNumbers = new Set<number>();
    const res = restoreBookmarksInStore(
      emptyStore(),
      { bookmarks: [bm], symbols: [] },
      { occupiedLines: new Map(), usedNumbers },
    );
    assert.strictEqual(res.restored, 1);
    assert.strictEqual(res.skipped, 0);
    assert.strictEqual(res.numbersDropped, 0);
    assert.deepStrictEqual(findBookmark(res.data, 'bm-1'), bm);
    assert.ok(usedNumbers.has(3));
  });

  it('函式書籤還原：放回 favorite、addedAt、tags、number、color，並保留既有自訂名稱與備註', () => {
    const snap = sampleSymbolMark();
    // 模擬 setFavorite(false) 後的 store：alias 與 note 還在，但 favorite/tags/number/color/addedAt 被清掉
    let data = setFavorite(
      { version: 1, symbols: [cloneSymbolMark(snap)], bookmarks: [] },
      { file: snap.file, path: snap.path, kind: snap.kind },
      false,
    );
    // 移除後使用者修改了備註：復原應保留最新備註，同時放回原本的 tags/number/color/addedAt
    data = {
      ...data,
      symbols: data.symbols.map((m) => ({ ...m, note: '更新後的備註' })),
    };

    const usedNumbers = new Set<number>();
    const res = restoreBookmarksInStore(
      data,
      { bookmarks: [], symbols: [snap] },
      { occupiedLines: new Map(), usedNumbers },
    );
    assert.strictEqual(res.restored, 1);
    assert.strictEqual(res.skipped, 0);
    const restored = findMark(res.data, snap);
    assert.strictEqual(restored?.favorite, true);
    assert.strictEqual(restored?.alias, '讀取文章');
    assert.strictEqual(restored?.note, '更新後的備註');
    assert.deepStrictEqual(restored?.tags, ['api', 'v2']);
    assert.strictEqual(restored?.number, 5);
    assert.strictEqual(restored?.color, 'blue');
    assert.strictEqual(restored?.addedAt, '2026-11-29T11:00:00.000Z');
    assert.ok(usedNumbers.has(5));
  });

  it('函式書籤原本沒有自訂名稱與備註（移除時整筆被 prune）：復原能完整建回並保留原標籤', () => {
    const snap = cloneSymbolMark(sampleSymbolMark({ alias: undefined, note: undefined, tags: ['only-old'] }));
    const res = restoreBookmarksInStore(
      emptyStore(),
      { bookmarks: [], symbols: [snap] },
      { occupiedLines: new Map(), usedNumbers: new Set() },
    );
    assert.strictEqual(res.restored, 1);
    const restored = findMark(res.data, snap);
    assert.deepStrictEqual(restored, snap);
  });

  it('衝突處理：目標行已有看得到的書籤時略過（行號書籤與函式書籤皆適用）；notOnBranch 不受行衝突影響', () => {
    const bmOnOccupied = sampleLineBookmark({ id: 'bm-occ', line: 5, number: 1 });
    const bmFree = sampleLineBookmark({ id: 'bm-free', line: 8, number: 2 });
    const bmAway = sampleLineBookmark({ id: 'bm-away', line: 5, status: 'notOnBranch', number: 4 });
    const symOnOccupied = sampleSymbolMark({ path: 'busy_fn', line: 12, number: 6 });

    const occupiedLines = new Map<string, Set<number>>([['app/views.py', new Set([5, 12])]]);
    const symbolLines = new Map<string, number>([[symbolLineKey(symOnOccupied), 12]]);
    const usedNumbers = new Set<number>();

    const res = restoreBookmarksInStore(
      emptyStore(),
      { bookmarks: [bmOnOccupied, bmFree, bmAway], symbols: [symOnOccupied] },
      { occupiedLines, symbolLines, usedNumbers },
    );

    assert.strictEqual(res.restored, 2);
    assert.strictEqual(res.skipped, 2);
    assert.strictEqual(findBookmark(res.data, 'bm-occ'), undefined);
    assert.ok(findBookmark(res.data, 'bm-free'));
    assert.ok(findBookmark(res.data, 'bm-away'));
    assert.strictEqual(findMark(res.data, symOnOccupied), undefined);
    // 被略過的書籤不應佔用號碼
    assert.strictEqual(usedNumbers.has(1), false);
    assert.strictEqual(usedNumbers.has(6), false);
    assert.strictEqual(usedNumbers.has(2), true);
    assert.strictEqual(usedNumbers.has(4), true);
  });

  it('衝突處理：號碼已被其他書籤使用時照樣放回但不帶號碼（支援跨資料夾共用 usedNumbers）', () => {
    const bm1 = sampleLineBookmark({ id: 'bm-a', line: 3, number: 1 });
    const bm2 = sampleLineBookmark({ id: 'bm-b', line: 4, number: 2 });
    const sm1 = sampleSymbolMark({ path: 'fn_a', line: 10, number: 1 });
    const usedNumbers = new Set<number>([1]);

    const folder1 = restoreBookmarksInStore(
      emptyStore(),
      { bookmarks: [bm1, bm2], symbols: [] },
      { occupiedLines: new Map(), usedNumbers },
    );
    assert.strictEqual(folder1.restored, 2);
    assert.strictEqual(folder1.numbersDropped, 1);
    assert.strictEqual(findBookmark(folder1.data, 'bm-a')?.number, undefined);
    assert.strictEqual(findBookmark(folder1.data, 'bm-b')?.number, 2);

    // 第二個資料夾沿用同一個 usedNumbers：2 號已被第一個資料夾復原使用，sm1 的 1 號也被原系統佔用
    const bm3 = sampleLineBookmark({ id: 'bm-c', file: 'lib/util.py', line: 1, number: 2 });
    const folder2 = restoreBookmarksInStore(
      emptyStore(),
      { bookmarks: [bm3], symbols: [sm1] },
      { occupiedLines: new Map(), usedNumbers },
    );
    assert.strictEqual(folder2.restored, 2);
    assert.strictEqual(folder2.numbersDropped, 2);
    assert.strictEqual(findBookmark(folder2.data, 'bm-c')?.number, undefined);
    assert.strictEqual(findMark(folder2.data, sm1)?.number, undefined);
    assert.strictEqual(findMark(folder2.data, sm1)?.favorite, true);
  });

  it('衝突處理：相同 id 或已是書籤的函式不會重複放回', () => {
    const bm = sampleLineBookmark({ id: 'dup-id', line: 2 });
    const sm = sampleSymbolMark({ path: 'already_fav', line: 15 });
    let data = addBookmark(emptyStore(), cloneLineBookmark(bm));
    data = { ...data, symbols: [cloneSymbolMark(sm)] };

    const res = restoreBookmarksInStore(
      data,
      { bookmarks: [bm], symbols: [sm] },
      { occupiedLines: new Map(), usedNumbers: new Set() },
    );
    assert.strictEqual(res.restored, 0);
    assert.strictEqual(res.skipped, 2);
    assert.strictEqual(res.data, data);
  });

  it('批次統計與單筆名稱、歷史紀錄與防重複點擊', () => {
    const history = new RemovalUndoHistory(2);
    assert.strictEqual(history.push([{ folderKey: 'f1', bookmarks: [], symbols: [] }]), undefined);

    const b1 = history.push([{ folderKey: 'f1', bookmarks: [sampleLineBookmark({ label: '重點A' })], symbols: [] }])!;
    assert.strictEqual(batchTotalCount(b1.folders), 1);
    assert.strictEqual(singleRemovedTitle(b1.folders), '重點A');

    const b2 = history.push([
      { folderKey: 'f1', bookmarks: [sampleLineBookmark({ id: 'x1' })], symbols: [sampleSymbolMark()] },
    ])!;
    assert.strictEqual(batchTotalCount(b2.folders), 2);
    assert.strictEqual(singleRemovedTitle(b2.folders), undefined);

    const b3 = history.push([{ folderKey: 'f2', bookmarks: [], symbols: [sampleSymbolMark({ alias: undefined, path: 'Cls.run' })] }])!;
    assert.strictEqual(singleRemovedTitle(b3.folders), 'run');
    // 上限 2 筆，最舊的 b1 已被淘汰
    assert.strictEqual(history.get(b1.id), undefined);
    assert.strictEqual(history.latest()?.id, b3.id);

    // 標記復原一次後再點第二次回傳 undefined（不做任何事）
    assert.ok(history.markRestored(b3.id));
    assert.strictEqual(history.markRestored(b3.id), undefined);

    // 寫入失敗時可取消標記
    history.unmarkRestored(b3.id);
    assert.ok(history.markRestored(b3.id));

    history.clear();
    assert.strictEqual(history.latest(), undefined);
  });

  it('同一批放回的書籤互相避開：先放回的占住那一行，需確認的書籤不占位', () => {
    const first = sampleLineBookmark({ id: 'same-1', line: 3, status: undefined, number: undefined });
    const second = sampleLineBookmark({ id: 'same-2', line: 3, status: undefined, number: undefined });
    const lostA = sampleLineBookmark({ id: 'lost-a', line: 9, status: 'lost', number: undefined });
    const lostB = sampleLineBookmark({ id: 'lost-b', line: 9, status: 'lost', number: undefined });
    const fnOnLine3 = sampleSymbolMark({ path: 'on_three', line: 3, number: undefined });

    const res = restoreBookmarksInStore(
      emptyStore(),
      { bookmarks: [first, second, lostA, lostB], symbols: [fnOnLine3] },
      { occupiedLines: new Map(), usedNumbers: new Set() },
    );

    assert.ok(findBookmark(res.data, 'same-1'));
    assert.strictEqual(findBookmark(res.data, 'same-2'), undefined, '同一批後放回、落在同一行的要略過');
    assert.strictEqual(findMark(res.data, fnOnLine3), undefined, '函式名稱行已被同一批的行號書籤占住');
    assert.ok(findBookmark(res.data, 'lost-a'));
    assert.ok(findBookmark(res.data, 'lost-b'), '需確認的書籤被限制到同一行時都要放回，不能遺失');
    assert.strictEqual(res.restored, 3);
    assert.strictEqual(res.skipped, 2);
  });

  it('找不到的函式（已刪除）不占位：不會擋掉移到同一行、仍存在的函式', () => {
    const deleted = sampleSymbolMark({ path: 'alpha', line: 0, number: undefined });
    const moved = sampleSymbolMark({ path: 'beta', line: 3, number: undefined });
    // beta 上移到第 0 行；alpha 已刪除，symbolLines 裡沒有它
    const symbolLines = new Map<string, number>([[symbolLineKey(moved), 0]]);
    const res = restoreBookmarksInStore(
      emptyStore(),
      { bookmarks: [], symbols: [deleted, moved] },
      { occupiedLines: new Map(), symbolLines, usedNumbers: new Set() },
    );
    assert.strictEqual(res.restored, 2);
    assert.strictEqual(res.skipped, 0);
    assert.strictEqual(findMark(res.data, moved)?.favorite, true);
  });

  it('只屬於別的分支（目前看不到）的書籤不檢查行衝突', () => {
    const otherBranch = sampleLineBookmark({ id: 'other-branch', line: 5, status: undefined, number: undefined });
    const res = restoreBookmarksInStore(
      emptyStore(),
      { bookmarks: [otherBranch], symbols: [] },
      { occupiedLines: new Map([['app/views.py', new Set([5])]]), usedNumbers: new Set(), isVisible: () => false },
    );
    assert.strictEqual(res.restored, 1);
    assert.ok(findBookmark(res.data, 'other-branch'));
  });

  it('寫入當下取快照：snapshotBookmarks 只取還在的書籤並深拷貝；removedFavorites 取出實際被取消的函式書籤', () => {
    let data = addBookmark(emptyStore(), sampleLineBookmark({ id: 'keep-me', line: 4 }));
    const snaps = snapshotBookmarks(data, ['keep-me', 'already-gone']);
    assert.deepStrictEqual(snaps.map((b) => b.id), ['keep-me']);
    snaps[0].tags!.push('changed');
    assert.deepStrictEqual(findBookmark(data, 'keep-me')?.tags, ['auth', 'todo'], '快照要是深拷貝');

    const a = { file: 'a.py', path: 'one', kind: 'function' as const };
    const b = { file: 'a.py', path: 'two', kind: 'function' as const };
    const c = { file: 'b.py', path: 'three', kind: 'function' as const };
    data = setFavorite(setFavorite(setFavorite(emptyStore(), a, true, 1), b, true, 5), c, true, 2);
    const removed = removedFavorites(data, unfavoriteFiles(data, 'a.py'));
    assert.deepStrictEqual(removed.map((m) => m.path).sort(), ['one', 'two']);
    assert.ok(removed.every((m) => m.favorite), '快照保留取消前的內容');
  });
});
