import * as assert from 'assert';
import * as vscode from 'vscode';
import type { ExtensionApi } from '../../../src/extension';
import { addBookmark, setFavorite, setTags } from '../../../src/storage/marks';
import { BookmarkItem, shownBookmarkItems } from '../../../src/bookmarks/unified';
import type { BmGroupNode, BookmarkNode, FavoriteNode, TreeNode } from '../../../src/views/tree';
import { activateExtension, cleanupWorkspaceStore, findNode, folder, open, resetWorkspace, runAndCancelQuickOpen, workspaceFile } from './helpers';

/** 書籤區目前列出的書籤名稱（行號書籤用 label，函式書籤用名稱路徑）。 */
async function listed(api: ExtensionApi): Promise<string[]> {
  const out: string[] = [];
  for (const g of (await api.provider.getChildren(api.provider.sections.bookmarks)) as BmGroupNode[]) {
    for (const n of (await api.provider.getChildren(g)) as (BookmarkNode | FavoriteNode)[]) {
      out.push(n.type === 'bookmark' ? (n.entry.bookmark.label ?? `#${n.entry.bookmark.line}`) : n.fav.mark.path);
    }
  }
  return out.sort();
}

const name = (i: BookmarkItem) => (i.kind === 'line' ? (i.entry.bookmark.label ?? '') : i.fav.mark.path);

describe('書籤組：用標籤切換一整組書籤', () => {
  let api: ExtensionApi;
  const views = () => workspaceFile('app', 'views.py');
  const indexKey = { file: 'app/views.py', path: 'index', kind: 'function' as const };
  const getKey = { file: 'app/views.py', path: 'ArticleView.get', kind: 'method' as const };

  before(async () => {
    api = await activateExtension();
  });

  beforeEach(async () => {
    await resetWorkspace(api);
    // login 組：行號書籤「登入」與函式書籤 index；不在組裡：行號書籤「其他」與函式書籤 ArticleView.get
    await api.store.update(folder(), (d) => {
      let next = addBookmark(d, { id: 'in-set', file: 'app/views.py', line: 0, label: '登入', tags: ['login'] });
      next = addBookmark(next, { id: 'out-set', file: 'app/views.py', line: 5, label: '其他' });
      next = setTags(setFavorite(next, indexKey, true, 4), indexKey, ['login']);
      return setFavorite(next, getKey, true, 11);
    });
    await api.favorites.refresh();
    await open(views(), api);
  });

  after(async () => {
    await cleanupWorkspaceStore(api);
  });

  it('切到一組：側邊欄、行號旁圖示、跳轉清單只看這組；第一列顯示目前的組；回到全部後恢復', async () => {
    assert.deepStrictEqual(await listed(api), ['ArticleView.get', 'index', '其他', '登入']);

    await vscode.commands.executeCommand('functionBookmarks.chooseBookmarkSet', 'login');
    assert.strictEqual(api.store.activeSet, 'login');
    const root = (await api.provider.getChildren()) as TreeNode[];
    assert.strictEqual(root[0].type, 'set', '第一列是目前的書籤組');
    const setItem = api.provider.getTreeItem(root[0]);
    assert.ok(String(setItem.label).includes('login'), String(setItem.label));
    assert.strictEqual(setItem.description, '2');
    assert.deepStrictEqual(await listed(api), ['index', '登入']);

    await api.gutter.update();
    assert.deepStrictEqual(api.gutter.linesFor(views(), 'bookmark'), [0]);
    assert.deepStrictEqual(api.gutter.linesFor(views(), 'favorite'), [4]);
    assert.deepStrictEqual(shownBookmarkItems(api.store, api.favorites).map(name).sort(), ['index', '登入']);

    // 「目前檔案」照樣列出全部函式；不在組裡的函式書籤顯示成還沒加入（沒有 ★）
    await api.refreshNow();
    const get = findNode(api.provider.currentSymbolNodes, 'ArticleView.get')!;
    assert.ok(!String(api.provider.getTreeItem(get).description).startsWith('★'));
    assert.ok(String(api.provider.getTreeItem(findNode(api.provider.currentSymbolNodes, 'index')!).description).startsWith('★'));

    await vscode.commands.executeCommand('functionBookmarks.showAllBookmarks');
    assert.strictEqual(api.store.activeSet, undefined);
    assert.notStrictEqual(((await api.provider.getChildren()) as TreeNode[])[0].type, 'set');
    assert.deepStrictEqual(await listed(api), ['ArticleView.get', 'index', '其他', '登入']);
    await api.gutter.update();
    assert.deepStrictEqual(api.gutter.linesFor(views(), 'bookmark'), [0, 5]);
  });

  it('在組裡新增書籤會加上組名；已有但不在組裡的書籤改成加進這組，不重複新增也不拿掉', async () => {
    await vscode.commands.executeCommand('functionBookmarks.chooseBookmarkSet', 'login');

    // 新的行號書籤
    await api.bookmarks.toggle({ uri: views(), line: 7 });
    const added = api.store.bookmarksFor(views()).find((b) => b.line === 7);
    assert.deepStrictEqual(added?.tags, ['login']);

    // 第 6 行已有「其他」（不在組裡）：加進這組
    await api.bookmarks.toggle({ uri: views(), line: 5 });
    const at5 = api.store.bookmarksFor(views()).filter((b) => b.line === 5);
    assert.strictEqual(at5.length, 1, '不重複新增');
    assert.deepStrictEqual(at5[0].tags, ['login']);

    // 已是函式書籤但不在組裡的 ArticleView.get：按 ☆ 加進這組，不會取消
    await api.refreshNow();
    await vscode.commands.executeCommand('functionBookmarks.addFavorite', findNode(api.provider.currentSymbolNodes, 'ArticleView.get'));
    const get = api.store.get(views(), { path: getKey.path, kind: getKey.kind });
    assert.strictEqual(get?.favorite, true);
    assert.deepStrictEqual(get?.tags, ['login']);

    assert.deepStrictEqual(await listed(api), ['ArticleView.get', 'index', '其他', '登入', '#7'].sort());

    // 組裡的書籤再按一次才是移除
    await api.bookmarks.toggle({ uri: views(), line: 7 });
    assert.strictEqual(api.store.bookmarksFor(views()).some((b) => b.line === 7), false);
  });

  it('依標籤分組時，從標籤列切換到那一組；新增書籤組（還沒有書籤）', async () => {
    await vscode.commands.executeCommand('functionBookmarks.groupBookmarksByTag');
    try {
      const groups = (await api.provider.getChildren(api.provider.sections.bookmarks)) as BmGroupNode[];
      const login = groups.find((g) => g.key === 'login')!;
      await vscode.commands.executeCommand('functionBookmarks.switchToTagSet', login);
      assert.strictEqual(api.store.activeSet, 'login');
    } finally {
      await vscode.commands.executeCommand('functionBookmarks.groupBookmarksByFile');
    }

    await vscode.commands.executeCommand('functionBookmarks.newBookmarkSet', 'refactor');
    assert.strictEqual(api.store.activeSet, 'refactor');
    assert.deepStrictEqual(await listed(api), []);
    await api.bookmarks.toggle({ uri: views(), line: 2 });
    assert.deepStrictEqual(api.store.bookmarksFor(views()).find((b) => b.line === 2)?.tags, ['refactor']);
    assert.deepStrictEqual(await listed(api), ['#2']);

    // 組名不能有空白：不切換
    await vscode.commands.executeCommand('functionBookmarks.newBookmarkSet', 'two words');
    assert.strictEqual(api.store.activeSet, 'refactor');
  });

  it('函式書籤可以有多個標籤：從「目前檔案」的 ★ 編輯標籤', async () => {
    await api.refreshNow();
    const index = findNode(api.provider.currentSymbolNodes, 'index')!;
    await vscode.commands.executeCommand('functionBookmarks.editBookmarkTags', index, '#login #auth #todo');
    assert.deepStrictEqual(api.store.get(views(), { path: 'index', kind: 'function' })?.tags, ['login', 'auth', 'todo']);
  });

  it('還沒確認前不改資料：取消「有名稱的書籤」與「設定號碼」時，組外的書籤不會被加進組；確定後才加進組', async () => {
    await vscode.commands.executeCommand('functionBookmarks.chooseBookmarkSet', 'login');
    const outTags = () => api.store.bookmarksFor(views()).find((b) => b.id === 'out-set')?.tags;

    await runAndCancelQuickOpen(() => api.bookmarks.addLabeled(undefined, { uri: views(), line: 5 }), '取消有名稱的書籤');
    assert.strictEqual(outTags(), undefined);
    await runAndCancelQuickOpen(() => api.extras.setNumber({ type: 'line', uri: views(), line: 5 }), '取消設定號碼');
    assert.strictEqual(outTags(), undefined);

    await api.extras.setNumber({ type: 'line', uri: views(), line: 5 }, 3);
    const at5 = api.store.bookmarksFor(views()).filter((b) => b.line === 5);
    assert.strictEqual(at5.length, 1, '不重複新增');
    assert.deepStrictEqual(at5[0].tags, ['login']);
    assert.strictEqual(at5[0].number, 3);

    // 已有號碼的組外書籤選「下一個空號」：保留號碼並加進組
    await api.store.update(folder(), (d) => addBookmark(d, { id: 'num-out', file: 'app/views.py', line: 2, number: 7 }));
    await api.extras.setNumber({ type: 'line', uri: views(), line: 2 }, 'next');
    const numOut = api.store.bookmarksFor(views()).find((b) => b.id === 'num-out');
    assert.deepStrictEqual([numOut?.number, numOut?.tags], [7, ['login']]);

    await api.bookmarks.addLabeled('改名', { uri: views(), line: 0 });
    assert.strictEqual(api.store.bookmarksFor(views()).find((b) => b.id === 'in-set')?.label, '改名');
  });

  it('同一行有組裡看得到的與組外的書籤：切換書籤移除看得到的那個，組外的不動；移到游標不能疊到組外書籤上', async () => {
    await api.store.update(folder(), (d) =>
      addBookmark(addBookmark(d, { id: 'shown7', file: 'app/views.py', line: 7, tags: ['login'] }), { id: 'hidden7', file: 'app/views.py', line: 7 }),
    );
    await vscode.commands.executeCommand('functionBookmarks.chooseBookmarkSet', 'login');
    await api.bookmarks.toggle({ uri: views(), line: 7 });
    const at7 = api.store.bookmarksFor(views()).filter((b) => b.line === 7);
    assert.deepStrictEqual(at7.map((b) => b.id), ['hidden7']);
    assert.strictEqual(at7[0].tags, undefined);

    const editor = await open(views(), api);
    editor.selection = new vscode.Selection(5, 0, 5, 0);
    const inSet = api.store.bookmarksFor(views()).find((b) => b.id === 'in-set')!;
    await api.bookmarks.moveToCursor({ type: 'bookmark', entry: { folder: folder(), uri: views(), bookmark: inSet } });
    assert.strictEqual(api.store.bookmarksFor(views()).find((b) => b.id === 'in-set')?.line, 0, '第 6 行已有組外書籤，不能移過去');
  });

  it('清除只清組裡的；跳到數字書籤只看這組；滑鼠提示的加入書籤對組外函式書籤是加進組', async () => {
    await api.store.update(folder(), (d) =>
      updateNumbers(d, { 'in-set': 1, 'out-set': 2 }),
    );
    await vscode.commands.executeCommand('functionBookmarks.chooseBookmarkSet', 'login');
    assert.strictEqual(await api.extras.goToNumber(2), undefined, '2 號不在這組');
    assert.strictEqual((await api.extras.goToNumber(1))?.line, 0);

    assert.strictEqual(await api.commands.toggleFavoriteAt(views(), getKey.path, getKey.kind, 11), 'joined');
    assert.deepStrictEqual(api.store.get(views(), { path: getKey.path, kind: getKey.kind })?.tags, ['login']);

    await api.bookmarks.clearAll(true);
    await api.favorites.refresh();
    assert.deepStrictEqual(api.store.bookmarksFor(views(), { includeHidden: true }).map((b) => b.id), ['out-set']);
    assert.strictEqual(api.store.get(views(), { path: indexKey.path, kind: indexKey.kind })?.favorite, undefined);
    await vscode.commands.executeCommand('functionBookmarks.showAllBookmarks');
    assert.deepStrictEqual(await listed(api), ['其他']);
  });
});

function updateNumbers(d: Parameters<typeof addBookmark>[0], numbers: Record<string, number>): Parameters<typeof addBookmark>[0] {
  return { ...d, bookmarks: d.bookmarks.map((b) => (numbers[b.id] ? { ...b, number: numbers[b.id] } : b)) };
}
