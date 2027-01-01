import * as assert from 'assert';
import * as cp from 'child_process';
import * as fsp from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import type { ExtensionApi } from '../../../src/extension';
import { addBookmark, emptyStore, parseStore, serializeStore, setFavorite, StoreData } from '../../../src/storage/marks';
import { ensureBookmarksFileExcluded } from '../../../src/storage/gitExcludeFs';
import { SnapshotProtection } from '../../../src/storage/snapshotProtection';
import { FolderPresence } from '../../../src/util/folderPresence';
import { uriKey } from '../../../src/util/uris';
import { activateExtension, cleanBothStorages, cleanupWorkspaceStore, folder, readStoreFile, resetWorkspace, waitFor, workspaceFile } from './helpers';

type FsPromises = Record<string, (...args: unknown[]) => Promise<unknown>>;

const diskFs = require('fs/promises') as FsPromises;
const METHODS = ['readFile', 'writeFile', 'stat', 'lstat', 'readdir', 'readlink', 'realpath', 'rename', 'open', 'mkdir', 'access', 'rm', 'utimes'];

function breakDisk(failure: (name: string, rel: string) => string | undefined | Promise<string | undefined>): () => void {
  const root = folder().uri.fsPath.toLowerCase();
  const inside = (target: unknown) => (typeof target === 'string' && `${target.toLowerCase()}${path.sep}`.startsWith(root + path.sep) ? path.relative(root, target.toLowerCase()).replace(/\\/g, '/') : undefined);
  const originals = new Map(METHODS.map((name) => [name, diskFs[name]]));
  for (const [name, original] of originals) {
    diskFs[name] = async (...args) => {
      const rel = args.slice(0, 2).map(inside).find((found) => found !== undefined);
      const code = rel === undefined ? undefined : await failure(name, rel);
      if (code) {
        throw Object.assign(new Error(`${code}: ${name}`), { code });
      }
      return original.call(diskFs, ...args);
    };
  }
  return () => originals.forEach((original, name) => (diskFs[name] = original));
}

const takeFolderAway = () => breakDisk(() => 'ENOENT');

const views = () => workspaceFile('app', 'views.py');
const ids = (data: StoreData | undefined) => (data?.bookmarks ?? []).map((b) => b.id).sort();

describe('專案資料夾暫時連不上（網路磁碟機斷線）', () => {
  let api: ExtensionApi;
  let bringBack: (() => void) | undefined;
  const reconnect = async () => {
    bringBack?.();
    bringBack = undefined;
    await waitFor(() => api.presence.isAway(folder()), (away) => !away, '發現專案資料夾連回來了');
  };
  const disconnect = () => {
    bringBack = takeFolderAway();
  };
  const settle = async () => {
    await api.store.flush();
    await api.external.idle();
    await api.favorites.whenReady();
  };

  let retryDelaysMs: readonly number[];

  before(async () => {
    api = await activateExtension();
    ({ retryDelaysMs } = api.presence);
  });

  beforeEach(async () => {
    await resetWorkspace(api);
    api.presence.retryDelaysMs = [50];
  });

  afterEach(async () => {
    bringBack?.();
    bringBack = undefined;
    await api.presence.check(folder());
    await settle();
  });

  after(async () => {
    api.presence.retryDelaysMs = retryDelaysMs;
    await cleanupWorkspaceStore(api);
  });

  const saved = setFavorite(
    addBookmark(emptyStore(), { id: 'kept', file: 'app/views.py', line: 1, label: '目前的書籤' }),
    { file: 'app/views.py', path: 'index', kind: 'function' },
    true,
    4,
  );

  it('開啟時連不上：不詢問要不要複製舊書籤，連回來後自動讀到書籤檔', async () => {
    await cleanBothStorages(api);
    api.store.suppressStoragePrompt = true;
    await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'workspaceState');
    await api.store.update(folder(), (d) => addBookmark(d, { id: 'old', file: 'app/views.py', line: 2, label: '以前刪掉的書籤' }));
    await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'file');
    await vscode.workspace.fs.createDirectory(workspaceFile('.vscode'));
    await vscode.workspace.fs.writeFile(workspaceFile('.vscode', 'function-bookmarks.json'), new TextEncoder().encode(serializeStore(saved)));

    disconnect();
    const reopened = api.recreateStore();
    reopened.suppressStoragePrompt = true;
    try {
      await reopened.init();
      assert.strictEqual(await reopened.checkOppositeStorage(), undefined, '連不上時不能當成沒有書籤');
      assert.strictEqual(reopened.isBroken(folder()), true, '連不上時不能寫入');
      assert.strictEqual(await reopened.update(folder(), (d) => addBookmark(d, { id: 'new', file: 'app/views.py', line: 5 })), false);
      await reconnect();
      await waitFor(() => reopened.bookmarksFor(views()).map((b) => b.id), (found) => found.join() === 'kept', '自動讀到書籤檔');
      assert.strictEqual(reopened.isBroken(folder()), false);
      assert.strictEqual(await readStoreFile(), serializeStore(saved), '書籤檔不可被改動');
    } finally {
      reopened.dispose();
      await cleanBothStorages(api);
    }
  });

  it('開啟時連不上、連回來後專案真的沒有書籤檔：照常詢問', async () => {
    await cleanBothStorages(api);
    api.store.suppressStoragePrompt = true;
    await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'workspaceState');
    await api.store.update(folder(), (d) => addBookmark(d, { id: 'old', file: 'app/views.py', line: 2 }));
    await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'file');
    disconnect();
    const reopened = api.recreateStore();
    reopened.suppressStoragePrompt = true;
    try {
      await reopened.init();
      assert.strictEqual(await reopened.checkOppositeStorage(), undefined);
      await reconnect();
      await waitFor(() => reopened.lastOppositeCheck, (found) => found?.from === 'workspaceState', '找到另一端的書籤');
    } finally {
      reopened.dispose();
      await cleanBothStorages(api);
    }
  });

  it('使用中斷線：書籤、函式書籤與專案清單都維持原樣，連回來後書籤檔沒有變', async () => {
    await api.store.update(folder(), () => saved);
    await settle();
    await api.project.list(folder());
    const before = { text: await readStoreFile(), rels: (await api.project.list(folder())).rels.length };
    assert.ok(before.rels > 0);
    assert.deepStrictEqual(api.favorites.all.map((f) => f.status), ['ok']);

    disconnect();
    await api.store.checkOnFocus();
    api.external.checkAll();
    await settle();
    await api.favorites.refresh();
    assert.strictEqual(api.presence.isAway(folder()), true);
    assert.deepStrictEqual(api.store.bookmarksFor(views()).map((b) => [b.id, b.status]), [['kept', undefined]]);
    assert.deepStrictEqual(api.favorites.all.map((f) => f.status), ['ok']);

    await reconnect();
    await settle();
    assert.deepStrictEqual(api.store.bookmarksFor(views()).map((b) => [b.id, b.status]), [['kept', undefined]]);
    assert.deepStrictEqual(api.favorites.all.map((f) => f.status), ['ok']);
    assert.strictEqual((await api.project.list(folder())).rels.length, before.rels);
    assert.strictEqual(await readStoreFile(), before.text);
  });

  it('斷線時新增的書籤，連回來後和別人同時新增的一起保留', async () => {
    api.store.saveRetryDelaysMs = [60_000];
    try {
      await api.store.update(folder(), () => saved);
      await settle();
      disconnect();
      await api.store.update(folder(), (d) => addBookmark(d, { id: 'offline', file: 'app/views.py', line: 6 }));
      assert.deepStrictEqual(api.store.bookmarksFor(views()).map((b) => b.id).sort(), ['kept', 'offline']);
      bringBack?.();
      await fsp.writeFile(
        workspaceFile('.vscode', 'function-bookmarks.json').fsPath,
        serializeStore(addBookmark(saved, { id: 'other', file: 'app/views.py', line: 8 })),
      );
      await reconnect();
      const written = await waitFor(async () => ids(parseStore((await readStoreFile()) ?? '')), (found) => found.includes('offline'), '斷線時新增的書籤已存檔');
      assert.deepStrictEqual(written, ['kept', 'offline', 'other']);
    } finally {
      api.store.saveRetryDelaysMs = [1000, 2000, 5000, 10000, 30000];
    }
  });

  it('斷線時新增、修改與刪除後就關掉編輯器，重開並連回來後照樣存回去', async () => {
    await api.store.update(folder(), () => addBookmark(saved, { id: 'removed', file: 'app/views.py', line: 3 }));
    await settle();
    const closing = api.recreateStore();
    await closing.init();
    disconnect();
    await closing.update(folder(), (d) => addBookmark(d, { id: 'offline', file: 'app/views.py', line: 6 }));
    await closing.update(folder(), (d) => ({ ...d, bookmarks: (d.bookmarks ?? []).filter((b) => b.id !== 'removed') }));
    closing.dispose();

    const reopened = api.recreateStore();
    try {
      await reopened.init();
      bringBack?.();
      await fsp.writeFile(
        workspaceFile('.vscode', 'function-bookmarks.json').fsPath,
        serializeStore(addBookmark(addBookmark(saved, { id: 'removed', file: 'app/views.py', line: 3 }), { id: 'other', file: 'app/views.py', line: 8 })),
      );
      await reconnect();
      const written = await waitFor(async () => ids(parseStore((await readStoreFile()) ?? '')), (found) => found.includes('offline'), '上次沒存到的書籤已存檔');
      assert.deepStrictEqual(written, ['kept', 'offline', 'other']);
      await reopened.flush();
      await api.store.flush();
      await reopened.checkOnFocus();
      await reopened.update(folder(), (d) => ({ ...d, bookmarks: (d.bookmarks ?? []).filter((b) => b.id !== 'offline') }));
    } finally {
      reopened.dispose();
    }
    const last = api.recreateStore();
    try {
      await last.init();
      assert.deepStrictEqual(last.bookmarksFor(views()).map((b) => b.id).sort(), ['kept', 'other'], '已經存回去的改動不能再套用一次');
    } finally {
      last.dispose();
    }
  });

  it('斷線時不會當成離開 Git 分支，也不會記下多餘的位置', async () => {
    cp.execFileSync('git', ['init', '-b', 'main'], { cwd: folder().uri.fsPath, stdio: 'pipe' });
    try {
      await api.branches.rescan();
      await api.store.update(folder(), () => saved);
      await settle();
      const changes: string[] = [];
      const sub = api.branches.onDidChange((e) => changes.push(`${e.from?.name} → ${e.to?.name}`));
      disconnect();
      await api.branches.refresh();
      assert.strictEqual(api.branches.name(folder()), 'main');
      await reconnect();
      await api.branches.refresh();
      sub.dispose();
      assert.deepStrictEqual(changes, []);
      assert.strictEqual(api.store.bookmarksFor(views())[0].positions, undefined);
    } finally {
      bringBack?.();
      await fsp.rm(workspaceFile('.git').fsPath, { recursive: true, force: true });
      await api.branches.rescan();
    }
  });

  it('斷線時清理已刪除分支的紀錄：不把所有分支都當成已刪除', async () => {
    cp.execFileSync('git', ['init', '-b', 'main'], { cwd: folder().uri.fsPath, stdio: 'pipe' });
    try {
      await api.branches.rescan();
      assert.ok(await api.branches.existingBranches(folder()));
      disconnect();
      assert.strictEqual(await api.branches.existingBranches(folder()), undefined);
      await api.branches.rescan();
      assert.strictEqual(api.branches.name(folder()), 'main');
    } finally {
      bringBack?.();
      await fsp.rm(workspaceFile('.git').fsPath, { recursive: true, force: true });
      await api.branches.rescan();
    }
  });

  it('斷線時已知連不上，就不再去讀網路磁碟機；延後存檔的改動關掉後也保留', async () => {
    await api.store.update(folder(), () => saved);
    await settle();
    const closing = api.recreateStore();
    await closing.init();
    let touches = 0;
    bringBack = breakDisk(() => {
      touches++;
      return 'ENOENT';
    });
    api.presence.retryDelaysMs = [60_000];
    await closing.update(folder(), (d) => addBookmark(d, { id: 'first', file: 'app/views.py', line: 5 }));
    assert.strictEqual(api.presence.isAway(folder()), true);
    touches = 0;
    await closing.update(folder(), (d) => addBookmark(d, { id: 'second', file: 'app/views.py', line: 6 }));
    await closing.update(folder(), (d) => addBookmark(d, { id: 'deferred', file: 'app/views.py', line: 7 }), { deferSave: true });
    await closing.checkOnFocus();
    await api.branches.refresh();
    assert.strictEqual(touches, 0);
    closing.dispose();

    bringBack();
    bringBack = undefined;
    const reopened = api.recreateStore();
    try {
      await reopened.init();
      assert.deepStrictEqual(reopened.bookmarksFor(views()).map((b) => b.id).sort(), ['deferred', 'first', 'kept', 'second']);
      await reopened.flush();
    } finally {
      reopened.dispose();
    }
  });

  it('重連的瞬間還有一次存檔卡著沒結束：結束後馬上再存，不必等下次重試', async () => {
    await api.store.update(folder(), () => saved);
    await settle();
    const store = api.recreateStore();
    try {
      await store.init();
      store.saveRetryDelaysMs = [60_000];
      let release!: () => void;
      const stuck = new Promise<void>((resolve) => (release = resolve));
      const read = store.readStoreFile;
      store.readStoreFile = async (file) => {
        store.readStoreFile = read;
        await stuck;
        throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
      };
      const updating = store.update(folder(), (d) => addBookmark(d, { id: 'stuck', file: 'app/views.py', line: 6 }));
      disconnect();
      assert.strictEqual(await api.presence.check(folder()), false);
      await reconnect();
      release();
      await updating;
      assert.deepStrictEqual(ids(parseStore((await readStoreFile()) ?? '')), ['kept', 'stuck']);
    } finally {
      store.dispose();
    }
  });

  it('斷線時切換存放位置：沒存到的改動保留；連回來後才詢問，而且知道書籤檔有書籤', async () => {
    await cleanBothStorages(api);
    await api.store.update(folder(), () => saved);
    await settle();
    disconnect();
    await api.store.update(folder(), (d) => addBookmark(d, { id: 'offline', file: 'app/views.py', line: 6 }));
    const reopened = api.recreateStore();
    reopened.suppressStoragePrompt = true;
    api.store.suppressStoragePrompt = true;
    try {
      await reopened.init();
      await reopened.chooseStorage('workspaceState');
      await reopened.update(folder(), () => addBookmark(emptyStore(), { id: 'editor', file: 'app/views.py', line: 2 }));
      await reopened.chooseStorage('file');
      assert.strictEqual(reopened.lastStorageSwitch?.to, undefined, '還連不上時不能說書籤檔沒有書籤');
      await reconnect();
      const offered = await waitFor(() => reopened.lastStorageSwitch, (found) => found?.to === 'file', '連回來後詢問');
      assert.strictEqual(offered?.targetHadData, true);
      assert.deepStrictEqual(reopened.bookmarksFor(views()).map((b) => b.id).sort(), ['kept', 'offline']);
      await reopened.flush();
    } finally {
      reopened.dispose();
      await cleanBothStorages(api);
    }
  });

  it('書籤存在編輯器時，開啟時連不上、連回來後仍會找到專案裡的書籤檔', async () => {
    await cleanBothStorages(api);
    await api.store.update(folder(), () => saved);
    await settle();
    disconnect();
    const reopened = api.recreateStore();
    reopened.suppressStoragePrompt = true;
    api.store.suppressStoragePrompt = true;
    try {
      await reopened.chooseStorage('workspaceState');
      await reopened.init();
      assert.strictEqual(await reopened.checkOppositeStorage(), undefined);
      await reconnect();
      await waitFor(() => reopened.lastOppositeCheck, (found) => found?.from === 'file', '找到專案裡的書籤檔');
    } finally {
      reopened.dispose();
      await cleanBothStorages(api);
    }
  });

  it('開啟時連不上，連回來讀到空的書籤檔時，先保護改名紀錄再通知更新', async () => {
    await cleanBothStorages(api);
    disconnect();
    const reopened = api.recreateStore();
    reopened.suppressStoragePrompt = true;
    const isProtected: boolean[] = [];
    try {
      await reopened.init();
      await reopened.checkOppositeStorage();
      const sub = reopened.onDidChange(() => isProtected.push(reopened.isSnapshotProtected(uriKey(views()))));
      await reconnect();
      await waitFor(() => isProtected.length, (count) => count > 0, '通知更新');
      sub.dispose();
      assert.ok(isProtected[0]);
    } finally {
      reopened.dispose();
    }
  });

  it('重讀的瞬間才斷線：分支、函式書籤與書籤位置都維持原樣', async () => {
    cp.execFileSync('git', ['init', '-b', 'main'], { cwd: folder().uri.fsPath, stdio: 'pipe' });
    try {
      await api.branches.rescan();
      await api.store.update(folder(), () => saved);
      await settle();
      for (const [part, run] of [['.git', () => api.branches.refresh()], ['app/views.py', () => api.favorites.refresh()], ['app/views.py', async () => api.external.checkAll()]] as const) {
        let looks = 0;
        bringBack = breakDisk((_name, rel) => (rel.startsWith(part) || (rel === '' && ++looks > 1) ? 'ENOENT' : undefined));
        api.presence.retryDelaysMs = [60_000];
        await run();
        await settle();
        assert.strictEqual(api.branches.name(folder()), 'main', part);
        assert.deepStrictEqual(api.favorites.all.map((f) => f.status), ['ok'], part);
        assert.deepStrictEqual(api.store.bookmarksFor(views()).map((b) => [b.status, b.positions]), [[undefined, undefined]], part);
        api.presence.retryDelaysMs = [50];
        bringBack();
        bringBack = undefined;
        await api.presence.check(folder());
        await settle();
      }
    } finally {
      bringBack?.();
      await fsp.rm(workspaceFile('.git').fsPath, { recursive: true, force: true });
      await api.branches.rescan();
    }
  });

  it('檔案時有時無時不會一直重試', async () => {
    await api.store.update(folder(), () => saved);
    await settle();
    bringBack = breakDisk((name, rel) => (name === 'readFile' && rel === 'app/views.py' ? 'ENOENT' : undefined));
    api.external.checkAll();
    await settle();
    assert.deepStrictEqual(api.store.bookmarksFor(views()).map((b) => b.status), [undefined]);
  });

  it('同時查詢只查一次；較晚才失敗的舊查詢不會把已經連回來的資料夾當成連不上', async () => {
    const presence = new FolderPresence();
    try {
      let stats = 0;
      let fail!: () => void;
      const late = new Promise<string>((resolve) => (fail = () => resolve('ETIMEDOUT')));
      bringBack = breakDisk((name) => (name === 'stat' && ++stats === 1 ? late : undefined));
      const checks = [presence.check(folder()), presence.check(folder()), presence.check(folder())];
      assert.strictEqual(await presence.read(folder(), async () => 'ok'), 'ok');
      fail();
      assert.deepStrictEqual(await Promise.all(checks), [true, true, true]);
      assert.strictEqual(stats, 1);
      assert.strictEqual(presence.isAway(folder()), false);
    } finally {
      presence.dispose();
    }
  });

  it('排除檔讀不到的瞬間才斷線時，不寫入，保留原本的內容', async () => {
    const dir = vscode.FileType.Directory;
    let looks = 0;
    const written: string[] = [];
    const missing = (uri: vscode.Uri) => vscode.FileSystemError.FileNotFound(uri);
    const provider: vscode.FileSystemProvider = {
      onDidChangeFile: new vscode.EventEmitter<vscode.FileChangeEvent[]>().event,
      watch: () => new vscode.Disposable(() => undefined),
      stat: (uri) => {
        if (uri.path === '/repo' || (uri.path === '/repo/.git' && ++looks <= 4)) {
          return { type: dir, ctime: 0, mtime: 0, size: 0 };
        }
        throw missing(uri);
      },
      readDirectory: () => [],
      createDirectory: () => undefined,
      readFile: (uri) => {
        throw missing(uri);
      },
      writeFile: (uri) => void written.push(uri.path),
      delete: () => undefined,
      rename: () => undefined,
    };
    const registration = vscode.workspace.registerFileSystemProvider('fb-away', provider);
    try {
      await assert.rejects(() => ensureBookmarksFileExcluded(vscode.Uri.parse('fb-away:/repo')));
      assert.deepStrictEqual(written, []);
      looks = -100;
      assert.strictEqual(await ensureBookmarksFileExcluded(vscode.Uri.parse('fb-away:/repo')), 'added');
      assert.deepStrictEqual(written, ['/repo/.git/info/exclude']);
    } finally {
      registration.dispose();
    }
  });

  it('舊的查詢還卡著時才真的斷線：新的查詢重新查，不沿用舊的', async () => {
    const presence = new FolderPresence();
    try {
      let fail!: () => void;
      let isGone = false;
      let stats = 0;
      const late = new Promise<string>((resolve) => (fail = () => resolve('ETIMEDOUT')));
      bringBack = breakDisk((name) => (name === 'stat' ? (++stats === 1 ? late : isGone ? 'ENOENT' : undefined) : undefined));
      const first = presence.check(folder());
      await presence.read(folder(), async () => 'ok');
      isGone = true;
      const second = presence.check(folder());
      fail();
      assert.deepStrictEqual([await first, await second, presence.isAway(folder())], [true, false, true]);
    } finally {
      presence.dispose();
    }
  });

  it('開啟後才 git init：之後 HEAD 短暫讀不到時照樣重讀；重新掃描時不沿用還沒結束的舊查詢', async () => {
    const gitDir = workspaceFile('.git').fsPath;
    const head = (name: string) => fsp.writeFile(path.join(gitDir, 'HEAD'), `ref: refs/heads/${name}\n`);
    const changes: (string | undefined)[] = [];
    const sub = api.branches.onDidChange((e) => changes.push(e.to?.name));
    try {
      await api.branches.rescan();
      let release!: () => void;
      const stuck = new Promise<string>((resolve) => (release = () => resolve('ENOENT')));
      let isStuck = true;
      bringBack = breakDisk((name, rel) => (isStuck && name === 'stat' && rel === '.git' ? ((isStuck = false), stuck) : undefined));
      const scanning = api.branches.rescan();
      await new Promise((resolve) => setTimeout(resolve, 50));
      await fsp.mkdir(gitDir);
      await head('inner');
      const again = api.branches.rescan();
      release();
      await Promise.all([scanning, again]);
      assert.strictEqual(api.branches.name(folder()), 'inner');
      bringBack();

      changes.length = 0;
      let reads = 0;
      bringBack = breakDisk((name, rel) => (name === 'readFile' && rel === '.git/head' && ++reads === 1 ? 'ENOENT' : undefined));
      await api.branches.refresh();
      assert.strictEqual(api.branches.name(folder()), 'inner');
      assert.deepStrictEqual(changes, []);
    } finally {
      bringBack?.();
      sub.dispose();
      await fsp.rm(gitDir, { recursive: true, force: true });
      await api.branches.rescan();
    }
  });

  it('連不上，或兩次連回來的處理還沒全部結束時，改名紀錄都受到保護', async () => {
    const isAway = { now: true };
    const protection = new SnapshotProtection(
      () => false,
      () => isAway.now,
    );
    const key = uriKey(views());
    try {
      assert.strictEqual(protection.isProtected(key), true);
      isAway.now = false;
      assert.strictEqual(protection.isProtected(key), false);
      const finish: (() => void)[] = [];
      const runs = [0, 1].map(() => protection.whileReturning(folder(), () => new Promise<void>((resolve) => finish.push(resolve))));
      finish[0]();
      await runs[0];
      assert.strictEqual(protection.isProtected(key), true);
      finish[1]();
      await runs[1];
      assert.strictEqual(protection.isProtected(key), false);
    } finally {
      protection.dispose();
    }
  });

  it('函式書籤最後一次重讀時才斷線，不標成找不到檔案', async () => {
    await api.store.update(folder(), () => saved);
    await settle();
    let stats = 0;
    let isGone = false;
    bringBack = breakDisk((name, rel) => {
      if (name === 'stat' && rel === 'app/views.py') {
        isGone = ++stats > 3;
        return stats === 3 ? undefined : 'ENOENT';
      }
      return isGone || rel === 'app/views.py' ? 'ENOENT' : undefined;
    });
    api.presence.retryDelaysMs = [60_000];
    await api.favorites.refresh();
    assert.ok(stats > 3);
    assert.deepStrictEqual(api.favorites.all.map((f) => f.status), ['ok']);
  });

  it('等待詢問搬移時移除了其中一個資料夾：只問還開著的，不留到以後', async () => {
    type Internals = { mode: string; delayedSwitch?: unknown; checkAfterFoldersChanged(): Promise<void> };
    const store = api.recreateStore();
    store.suppressStoragePrompt = true;
    const internals = store as unknown as Internals;
    try {
      await store.init();
      const gone = 'file:///gone';
      internals.delayedSwitch = { from: 'workspaceState', to: 'file', prevData: new Map([[gone, saved], [uriKey(folder().uri), saved]]) };
      await internals.checkAfterFoldersChanged();
      assert.deepStrictEqual([...store.lastStorageSwitch!.prevData.keys()], [uriKey(folder().uri)]);
      store.lastStorageSwitch = undefined;
      internals.delayedSwitch = { from: 'workspaceState', to: 'file', prevData: new Map([[gone, saved]]) };
      await internals.checkAfterFoldersChanged();
      assert.deepStrictEqual([store.lastStorageSwitch, internals.delayedSwitch], [undefined, undefined]);
    } finally {
      store.dispose();
    }
  });

  it('延後存檔還沒開始就關閉、而且讀取一直卡著：改動保留；寫入時才斷線不跳警告', async () => {
    await api.store.update(folder(), () => saved);
    await settle();
    const closing = api.recreateStore();
    await closing.init();
    let release!: () => void;
    const stuck = new Promise<string>((_resolve, reject) => (release = () => reject(new Error('closed'))));
    closing.readStoreFile = () => stuck;
    await closing.update(folder(), (d) => addBookmark(d, { id: 'deferred', file: 'app/views.py', line: 7 }), { deferSave: true });
    closing.dispose();
    const reopened = api.recreateStore();
    try {
      await reopened.init();
      assert.deepStrictEqual(reopened.bookmarksFor(views()).map((b) => b.id).sort(), ['deferred', 'kept']);
      release();
      await reopened.flush();
      reopened.writeStoreFile = async () => {
        disconnect();
        throw Object.assign(new Error('write'), { code: 'ENOENT' });
      };
      await reopened.update(folder(), (d) => addBookmark(d, { id: 'late', file: 'app/views.py', line: 8 }));
      assert.strictEqual(api.presence.isAway(folder()), true);
      assert.strictEqual(reopened.saveWarningCount, 0);
    } finally {
      reopened.dispose();
    }
  });

  it('巢狀專案的 .git 讀到一半斷線時，不會寫進外層專案的排除檔', async () => {
    let looks = 0;
    const written: string[] = [];
    const missing = (uri: vscode.Uri) => vscode.FileSystemError.FileNotFound(uri);
    const isThere = (at: string) => ['/parent', '/parent/.git', '/parent/sub'].includes(at) || (at === '/parent/sub/.git' && ++looks <= 1);
    const registration = vscode.workspace.registerFileSystemProvider('fb-nested', {
      onDidChangeFile: new vscode.EventEmitter<vscode.FileChangeEvent[]>().event,
      watch: () => new vscode.Disposable(() => undefined),
      stat: (uri) => {
        if (isThere(uri.path)) {
          return { type: vscode.FileType.Directory, ctime: 0, mtime: 0, size: 0 };
        }
        throw missing(uri);
      },
      readDirectory: () => [],
      createDirectory: () => undefined,
      readFile: (uri) => {
        throw missing(uri);
      },
      writeFile: (uri) => void written.push(uri.path),
      delete: () => undefined,
      rename: () => undefined,
    });
    try {
      await assert.rejects(() => ensureBookmarksFileExcluded(vscode.Uri.parse('fb-nested:/parent/sub')));
      assert.deepStrictEqual(written, []);
    } finally {
      registration.dispose();
    }
  });
});
