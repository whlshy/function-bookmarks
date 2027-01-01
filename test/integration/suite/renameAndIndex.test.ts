import * as assert from 'assert';
import * as fsp from 'fs/promises';
import * as vscode from 'vscode';
import type { ExtensionApi } from '../../../src/extension';
import { addBookmark, setAlias, setFavorite, setNote } from '../../../src/storage/marks';
import { ProjectFiles } from '../../../src/symbols/projectFiles';
import { SymbolService } from '../../../src/symbols/symbolService';
import { FileEvents } from '../../../src/util/fileEvents';
import { uriKey } from '../../../src/util/uris';
import {
  activateExtension,
  cleanupWorkspaceStore,
  findNode,
  folder,
  open,
  openAt,
  resetWorkspace,
  waitFor,
  workspaceFile,
} from './helpers';

describe('函式改名、書籤索引與顯示細節', () => {
  let api: ExtensionApi;

  before(async () => {
    api = await activateExtension();
  });

  beforeEach(async () => {
    await resetWorkspace(api, { closeEditors: true });
  });

  after(async () => {
    await cleanupWorkspaceStore(api);
  });

  describe('刪除函式不誤轉書籤與先前函式紀錄', () => {
    const fileUri = () => workspaceFile('app', 'tmp_b3_reconcile.py');
    const rel = 'app/tmp_b3_reconcile.py';
    const initial = ['def foo():', '    return 1', '', 'def bar():', '    return 2', '', 'def baz():', '    return 3', ''].join('\n');
    const deleted = ['def bar():', '    return 2', '', 'def baz():', '    return 3', ''].join('\n');
    const renamed = ['def fooNew():', '    return 1', '', 'def bar():', '    return 2', '', 'def baz():', '    return 3', ''].join('\n');

    afterEach(async () => {
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor').then(undefined, () => undefined);
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await fsp.rm(fileUri().fsPath, { force: true });
    });

    it('刪除 foo 後 bar 補位到同一行，書籤與名稱備註留在 foo 不轉到 bar；復原後回到 foo，移除書籤後清除紀錄', async () => {
      await fsp.writeFile(fileUri().fsPath, initial, 'utf8');
      await api.store.update(folder(), (d) => {
        let next = setFavorite(d, { file: rel, path: 'foo', kind: 'function' }, true, 0);
        next = setAlias(next, { file: rel, path: 'foo', kind: 'function' }, '核心入口', 'foo', 0);
        return setNote(next, { file: rel, path: 'foo', kind: 'function' }, '重要備註', 0);
      });
      await api.favorites.refresh();
      assert.ok(api.symbolHistory.get(uriKey(fileUri()))?.has('function\u0000bar'));

      const editor = await open(fileUri(), api);
      await editor.edit((eb) => eb.replace(new vscode.Range(0, 0, editor.document.lineCount, 0), deleted));
      await api.favorites.refresh();
      await api.reconciler.reconcile(editor.document);

      const fooMark = api.store.get(fileUri(), { path: 'foo', kind: 'function' });
      assert.strictEqual(fooMark?.favorite, true);
      assert.strictEqual(fooMark?.alias, '核心入口');
      assert.strictEqual(fooMark?.note, '重要備註');
      assert.strictEqual(api.store.get(fileUri(), { path: 'bar', kind: 'function' }), undefined);
      assert.strictEqual(api.favorites.all.find((f) => f.mark.path === 'foo')?.status, 'missing');

      await editor.edit((eb) => eb.replace(new vscode.Range(0, 0, editor.document.lineCount, 0), initial));
      await api.favorites.refresh();
      await api.reconciler.reconcile(editor.document);
      assert.strictEqual(api.favorites.all.find((f) => f.mark.path === 'foo')?.status, 'ok');
      assert.strictEqual(api.store.get(fileUri(), { path: 'bar', kind: 'function' }), undefined);

      await api.store.update(folder(), (d) => setFavorite(setAlias(setNote(d, { file: rel, path: 'foo', kind: 'function' }, undefined), { file: rel, path: 'foo', kind: 'function' }, undefined, 'foo'), { file: rel, path: 'foo', kind: 'function' }, false));
      await api.favorites.refresh();
      assert.strictEqual(api.symbolHistory.get(uriKey(fileUri())), undefined);
    });

    it('只有備註、沒加書籤的函式：刪除後備註不會轉到補位的函式', async () => {
      await fsp.writeFile(fileUri().fsPath, initial, 'utf8');
      const editor = await open(fileUri(), api);
      await api.store.update(folder(), (d) => setNote(d, { file: rel, path: 'foo', kind: 'function' }, '重要備註', 0));
      await waitFor(() => api.symbolHistory.get(uriKey(fileUri()))?.has('function\u0000bar'), (v) => v === true, '開啟中的檔案留下函式紀錄');

      await editor.edit((eb) => eb.replace(new vscode.Range(0, 0, editor.document.lineCount, 0), deleted));
      await api.reconciler.reconcile(editor.document);
      assert.strictEqual(api.store.get(fileUri(), { path: 'foo', kind: 'function' })?.note, '重要備註');
      assert.strictEqual(api.store.get(fileUri(), { path: 'bar', kind: 'function' }), undefined);
    });

    it('更新書籤期間才出現的函式書籤，不會被標成找不到檔案', async () => {
      await fsp.writeFile(fileUri().fsPath, initial, 'utf8');
      const views = workspaceFile('app', 'views.py');
      await api.store.update(folder(), (d) => setFavorite(d, { file: 'app/views.py', path: 'index', kind: 'function' }, true, 0));
      await api.favorites.whenReady();
      const original = api.store.update.bind(api.store);
      let added = false;
      api.store.update = async (target, fn, options) => {
        const result = await original(target, fn, options);
        if (!added) {
          added = true;
          await original(target, (d) => setFavorite(d, { file: rel, path: 'foo', kind: 'function' }, true, 0));
        }
        return result;
      };
      const seen = new Set<string>();
      const sub = api.favorites.onDidChange(() => api.favorites.all.forEach((f) => seen.add(f.status)));
      try {
        await api.favorites.refresh();
      } finally {
        Reflect.deleteProperty(api.store, 'update');
        sub.dispose();
      }
      await api.favorites.whenReady();
      assert.strictEqual(added, true);
      assert.deepStrictEqual([...seen], ['ok']);
      const foo = api.favorites.all.find((f) => f.mark.path === 'foo');
      assert.deepStrictEqual([foo?.status, foo?.symbol?.name], ['ok', 'foo']);
      assert.ok(api.store.hasFavoritesIn(views));
    });

    it('真正改名（foo 改為 fooNew）仍會跟隨，改名後又復原書籤回到 foo', async () => {
      await fsp.writeFile(fileUri().fsPath, initial, 'utf8');
      await api.store.update(folder(), (d) => setFavorite(d, { file: rel, path: 'foo', kind: 'function' }, true, 0));
      await api.favorites.refresh();

      const editor = await open(fileUri(), api);
      await editor.edit((eb) => eb.replace(new vscode.Range(0, 0, editor.document.lineCount, 0), renamed));
      await api.favorites.refresh();
      await api.reconciler.reconcile(editor.document);
      assert.strictEqual(api.store.get(fileUri(), { path: 'foo', kind: 'function' }), undefined);
      assert.strictEqual(api.store.get(fileUri(), { path: 'fooNew', kind: 'function' })?.favorite, true);

      await editor.edit((eb) => eb.replace(new vscode.Range(0, 0, editor.document.lineCount, 0), initial));
      await api.favorites.refresh();
      await api.reconciler.reconcile(editor.document);
      assert.strictEqual(api.store.get(fileUri(), { path: 'fooNew', kind: 'function' }), undefined);
      assert.strictEqual(api.store.get(fileUri(), { path: 'foo', kind: 'function' })?.favorite, true);
    });
  });

  describe('索引查詢與游標書籤上下文', () => {
    it('bookmarksFor 回傳副本不影響快取，hasFavoritesUnder 涵蓋檔案與上層資料夾，游標上下文正確', async () => {
      const views = workspaceFile('app', 'views.py');
      await api.store.update(folder(), (d) => {
        let next = addBookmark(d, { id: 'b4-2', file: 'app/views.py', line: 10 });
        next = addBookmark(next, { id: 'b4-1', file: 'app/views.py', line: 2 });
        return setFavorite(next, { file: 'app/views.py', path: 'index', kind: 'function' }, true, 4);
      });

      const list = api.store.bookmarksFor(views);
      assert.deepStrictEqual(list.map((b) => b.id), ['b4-1', 'b4-2']);
      list.pop();
      assert.strictEqual(api.store.bookmarksFor(views).length, 2);

      assert.strictEqual(api.store.hasSymbolMarks(views), true);
      assert.strictEqual(api.store.hasFavoritesIn(views), true);
      assert.strictEqual(api.store.hasFavoritesUnder(views), true);
      assert.strictEqual(api.store.hasFavoritesUnder(workspaceFile('app')), true);
      assert.strictEqual(api.store.hasFavoritesUnder(folder().uri), true);
      assert.strictEqual(api.store.hasFavoritesUnder(workspaceFile('docs')), false);

      await openAt(views, 4, api);
      assert.strictEqual(await api.updateCursorBookmarkContext(), true);
      await openAt(views, 0, api);
      assert.strictEqual(await api.updateCursorBookmarkContext(), false);
    });
  });

  describe('未開啟檔案以 stat 命中快取不重讀檔', () => {
    const tmpUri = () => workspaceFile('app', 'tmp_b5_cache.py');

    afterEach(async () => {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await fsp.rm(tmpUri().fsPath, { force: true });
    });

    it('版本未變時直接命中快取不重讀檔；修改內容、呼叫 invalidate 或開啟切換語言後重新解析', async () => {
      await fsp.writeFile(tmpUri().fsPath, 'def alpha():\n    return 1\n', 'utf8');
      const service = new SymbolService();

      const first = await service.getForUri(tmpUri());
      assert.strictEqual(first?.symbols.map((s) => s.name).join(','), 'alpha');

      const second = await service.getForUri(tmpUri());
      assert.strictEqual(second, first);

      await new Promise((r) => setTimeout(r, 25));
      await fsp.writeFile(tmpUri().fsPath, 'def alpha():\n    return 1\n\ndef beta():\n    return 2\n', 'utf8');
      const third = await service.getForUri(tmpUri());
      assert.notStrictEqual(third, first);
      assert.deepStrictEqual(third?.symbols.map((s) => s.name), ['alpha', 'beta']);

      service.invalidate();
      const fourth = await service.getForUri(tmpUri());
      assert.notStrictEqual(fourth, third);
      assert.deepStrictEqual(fourth?.symbols.map((s) => s.name), ['alpha', 'beta']);

      const doc = await vscode.workspace.openTextDocument(tmpUri());
      await vscode.window.showTextDocument(doc);
      const openRes = await service.getForUri(tmpUri());
      assert.strictEqual(openRes?.languageId, 'python');
      const switched = await vscode.languages.setTextDocumentLanguage(doc, 'json');
      const afterLang = await service.getForUri(switched.uri);
      assert.strictEqual(afterLang?.languageId, 'json');
      assert.strictEqual(afterLang?.symbols.length, 0);
    });
  });

  describe('檔案或設定變動後，不沿用舊的偵測結果', () => {
    const tmpUri = () => workspaceFile('app', 'tmp_fresh.py');

    afterEach(async () => {
      await vscode.workspace.getConfiguration('files').update('encoding', undefined, vscode.ConfigurationTarget.Workspace);
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await fsp.rm(tmpUri().fsPath, { force: true });
    });

    it('剛改過的檔案又被改成一樣大小、一樣時間的內容時，仍會重新偵測', async () => {
      await fsp.writeFile(tmpUri().fsPath, 'def alpha():\n    return 1\n', 'utf8');
      const { atime, mtime } = await fsp.stat(tmpUri().fsPath);
      await fsp.utimes(tmpUri().fsPath, atime, mtime);
      const service = new SymbolService();
      assert.deepStrictEqual((await service.getForUri(tmpUri()))?.symbols.map((s) => s.name), ['alpha']);
      await fsp.writeFile(tmpUri().fsPath, 'def omega():\n    return 1\n', 'utf8');
      await fsp.utimes(tmpUri().fsPath, atime, mtime);
      assert.deepStrictEqual((await service.getForUri(tmpUri()))?.symbols.map((s) => s.name), ['omega']);
      service.dispose();
    });

    it('改變 files.encoding 後，依新的編碼重新偵測未開啟的檔案', async () => {
      const page = workspaceFile('docs', 'tmp_big5.md');
      const names = async () => (await api.service.getForUri(page))?.symbols.map((s) => s.name).join();
      try {
        await fsp.mkdir(workspaceFile('docs').fsPath, { recursive: true });
        await fsp.writeFile(page.fsPath, Buffer.from([0x23, 0x20, 0xa4, 0xa4, 0xa4, 0xe5, 0x0a]));
        const past = new Date(Date.now() - 60000);
        await fsp.utimes(page.fsPath, past, past);
        assert.notStrictEqual(await names(), '中文');
        await vscode.workspace.getConfiguration('files').update('encoding', 'big5', vscode.ConfigurationTarget.Workspace);
        await waitFor(names, (v) => v === '中文', '依 Big5 重新偵測');
      } finally {
        await fsp.rm(page.fsPath, { force: true });
      }
    });

    it('「整個專案」裡標示沒有函式的檔案，在編輯器外加了函式後會更新', async () => {
      await fsp.writeFile(tmpUri().fsPath, 'x = 1\n', 'utf8');
      const provider = api.recreateProvider();
      try {
        const file = { type: 'file', folder: folder(), rel: 'app/tmp_fresh.py', uri: tmpUri(), parent: provider.sections.project } as const;
        const counts = provider as unknown as { withCounts: (nodes: unknown[]) => unknown[] };
        counts.withCounts([file]);
        await provider.whenCounted();
        assert.strictEqual(provider.getTreeItem(file).collapsibleState, vscode.TreeItemCollapsibleState.None);
        await fsp.writeFile(tmpUri().fsPath, 'def later():\n    return 1\n', 'utf8');
        await waitFor(() => provider.getTreeItem(file).collapsibleState, (v) => v === vscode.TreeItemCollapsibleState.Collapsed, { label: '檔案可以展開', timeoutMs: 10000 });
      } finally {
        provider.dispose();
      }
    }).timeout(20000);
  });

  describe('「整個專案」的檔案清單', () => {
    const only = () => workspaceFile('only-here', 'one.fbonly');
    const project = () => vscode.workspace.getConfiguration('functionBookmarks.project');

    afterEach(async () => {
      await project().update('include', undefined, vscode.ConfigurationTarget.Workspace);
      await project().update('exclude', undefined, vscode.ConfigurationTarget.Workspace);
      await fsp.rm(workspaceFile('only-here').fsPath, { recursive: true, force: true });
    });

    it('只設定一個排除樣式時也會排除；沒展開過就刪光檔案也會通知', async () => {
      await fsp.mkdir(workspaceFile('only-here', 'skip').fsPath, { recursive: true });
      await fsp.writeFile(only().fsPath, 'x', 'utf8');
      await fsp.writeFile(workspaceFile('only-here', 'skip', 'two.fbonly').fsPath, 'x', 'utf8');
      await project().update('include', '**/*.fbonly', vscode.ConfigurationTarget.Workspace);
      await project().update('exclude', ['**/skip/**'], vscode.ConfigurationTarget.Workspace);
      const files = new FileEvents();
      const listing = new ProjectFiles(files, api.presence);
      const probing = new ProjectFiles(files, api.presence);
      try {
        assert.deepStrictEqual((await listing.list(folder())).rels, ['only-here/one.fbonly']);
        assert.strictEqual(await probing.hasAny(), true);
        let notified = 0;
        probing.onDidChange(() => notified++);
        await fsp.rm(only().fsPath);
        await waitFor(() => notified, (n) => n > 0, { label: '刪光檔案後的通知', timeoutMs: 10000 });
        assert.strictEqual(await probing.hasAny(), false);
      } finally {
        listing.dispose();
        probing.dispose();
        files.dispose();
      }
    }).timeout(20000);
  });

  describe('ProjectFiles 掃描失敗後移除快取可重試', () => {
    it('list 失敗後自動清除快取，下一次呼叫可重新掃描成功', async () => {
      const files = new FileEvents();
      const pf = new ProjectFiles(files, api.presence);
      try {
        const origScan = (pf as unknown as { scan: (f: vscode.WorkspaceFolder) => Promise<unknown> }).scan.bind(pf);
        let calls = 0;
        (pf as unknown as { scan: (f: vscode.WorkspaceFolder) => Promise<unknown> }).scan = async (f: vscode.WorkspaceFolder) => {
          calls++;
          if (calls === 1) {
            throw new Error('simulated scan failure');
          }
          return origScan(f);
        };
        await assert.rejects(() => pf.list(folder()), /simulated scan failure/);
        const ok = await pf.list(folder());
        assert.strictEqual(calls, 2);
        assert.ok(ok.rels.length > 0);
      } finally {
        pf.dispose();
        files.dispose();
      }
    });
  });

  describe('名稱含 List<T> 與 $(star) 時在提示框與側邊欄正確跳脫', () => {
    it('gutter、hover 與側邊欄 tooltip 保留 <T> 與字面 $(star)，且 hover 圖示與連結不受影響', async () => {
      const viewsUri = workspaceFile('app', 'views.py');
      const editor = await open(viewsUri, api);
      const post = findNode(api.provider.currentSymbolNodes, 'ArticleView.post')!;
      const weirdName = 'List<T> $(star)';

      await api.commands.setFavorite(post, true);
      await api.commands.rename(post, weirdName);
      await api.favorites.refresh();

      const bodyLine = post.symbol.nameLine + 1;
      editor.selection = new vscode.Selection(bodyLine, 0, bodyLine, 0);
      await api.bookmarks.addLabeled(weirdName, { uri: viewsUri, line: bodyLine });
      const bm = api.store.bookmarksFor(viewsUri).find((b) => b.line === bodyLine)!;
      await api.bookmarks.editNote({ type: 'bookmark', entry: { folder: folder(), uri: viewsUri, bookmark: bm } }, '行備註');
      await api.gutter.update();

      const gutterHover = api.gutter.hoverAt(viewsUri, bodyLine) ?? '';
      assert.ok(gutterHover.includes('**List\\<T\\> $\\(star\\)**'), `gutter hover 未正確跳脫：${gutterHover}`);
      assert.ok(!gutterHover.includes('List<T>'));

      const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
        'vscode.executeHoverProvider',
        viewsUri,
        new vscode.Position(post.symbol.nameLine, post.symbol.nameStartCol),
      );
      const hoverMd = (hovers ?? [])
        .flatMap((h) => h.contents)
        .map((c) => (typeof c === 'string' ? c : (c as vscode.MarkdownString).value))
        .find((v) => v.includes('command:functionBookmarks.hoverAction'));
      assert.ok(hoverMd, '應回傳 hover 內容');
      assert.ok(hoverMd.includes('$(star-full) **List\\<T\\> $\\(star\\)**'), `hover 應保留圖示並跳脫名稱：${hoverMd}`);
      assert.ok(hoverMd.includes('[$(star-full) ') && hoverMd.includes('[$(edit) '), 'hover 操作連結與圖示不應受影響');

      const postTooltip = (api.provider.getTreeItem(post).tooltip as vscode.MarkdownString).value;
      assert.ok(postTooltip.includes('**List\\<T\\> $\\(star\\)**'));
      await waitFor(() => api.gutter.linesFor(viewsUri, 'bookmark').includes(bodyLine), (v) => v, 'gutter 記錄書籤行');
    });
  });
});
