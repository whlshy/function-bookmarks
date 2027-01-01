import * as assert from 'assert';
import * as fsp from 'fs/promises';
import * as vscode from 'vscode';
import { makeAnchor } from '../../../src/bookmarks/model';
import { run as runCli } from '../../../src/cli/run';
import type { ExtensionApi } from '../../../src/extension';
import { addBookmark, emptyStore, parseStore, serializeStore, setAlias, setFavorite, setNote } from '../../../src/storage/marks';
import { hashStoreData } from '../../../src/storage/storageMode';
import { uriKey } from '../../../src/util/uris';
import {
  activateExtension,
  cleanBothStorages,
  cleanupWorkspaceStore,
  fileExists,
  findNode,
  folder,
  open,
  readStoreFile,
  resetWorkspace,
  runAndCancelQuickOpen,
  waitFor,
  workspaceFile,
} from './helpers';

describe('存放位置、寫入佇列、壞檔保護與啟動效能', () => {
  let api: ExtensionApi;

  before(async () => {
    api = await activateExtension();
  });

  beforeEach(async () => {
    await resetWorkspace(api);
  });

  after(async () => {
    await cleanupWorkspaceStore(api);
  });

  describe('寫入佇列、手動還原與壞檔保護（CR-05）', () => {
    it('書籤檔格式壞掉時不覆寫，刪除或修好壞檔後下次操作立刻恢復正常', async () => {
      const file = workspaceFile('.vscode', 'function-bookmarks.json');
      try {
        await vscode.workspace.fs.writeFile(file, new TextEncoder().encode('{ broken'));
        await waitFor(() => api.store.isBroken(folder()), (v) => v, { label: '偵測到書籤檔 JSON 損壞', timeoutMs: 15000 });
        assert.strictEqual(api.store.brokenReason(folder()), 'invalid');
        const editor = await open(workspaceFile('app', 'views.py'), api);
        await vscode.commands.executeCommand('functionBookmarks.addFavorite', findNode(api.provider.currentSymbolNodes, 'index'));
        assert.strictEqual(await readStoreFile(), '{ broken');

        await vscode.workspace.fs.delete(file);
        await vscode.commands.executeCommand('functionBookmarks.addFavorite', findNode(api.provider.currentSymbolNodes, 'index'));
        assert.strictEqual(api.store.isBroken(folder()), false, '刪掉壞檔後下次寫入應立刻解除損壞狀態');
        assert.ok(
          api.store.allFavorites().some((f) => f.mark.file === 'app/views.py' && f.mark.path === 'index'),
          '刪掉壞檔後應成功寫入函式書籤',
        );
        assert.ok((await readStoreFile())?.includes('"index"'), '磁碟書籤檔應已寫入新函式書籤');

        await vscode.workspace.fs.writeFile(file, new TextEncoder().encode('{ broken again'));
        await waitFor(() => api.store.isBroken(folder()), (v) => v, { label: '再次偵測到書籤檔 JSON 損壞', timeoutMs: 15000 });
        const restored = addBookmark(
          setFavorite(emptyStore(), { file: 'app/views.py', path: 'index', kind: 'function' }, true, 4),
          { id: 'kept-bm', file: 'app/views.py', line: 1, label: '原有書籤' },
        );
        await vscode.workspace.fs.writeFile(file, new TextEncoder().encode(serializeStore(restored)));
        editor.selection = new vscode.Selection(5, 0, 5, 0);
        await vscode.commands.executeCommand('functionBookmarks.toggleBookmark');
        assert.strictEqual(api.store.isBroken(folder()), false, '修好壞檔後 toggleBookmark 應立刻解除損壞狀態');
        const bms = api.store.bookmarksFor(workspaceFile('app', 'views.py'));
        assert.ok(bms.some((b) => b.id === 'kept-bm' && b.line === 1), '修回檔案裡的原有行號書籤應保留');
        assert.ok(bms.some((b) => b.line === 5), '新加的行號書籤應存在');
        assert.ok(
          api.store.allFavorites().some((f) => f.mark.file === 'app/views.py' && f.mark.path === 'index'),
          '修回檔案裡的原有函式書籤應保留',
        );
        await api.favorites.whenReady();
        assert.ok(
          api.favorites.all.some((f) => f.mark.file === 'app/views.py' && f.mark.path === 'index' && f.status === 'ok'),
          '修回含函式書籤的檔案後 FavoritesModel 應同步更新',
        );
      } finally {
        await vscode.workspace.fs.delete(file).then(undefined, () => undefined);
      }
    }).timeout(30000);

    it('啟動時書籤檔暫時讀不到（鎖檔／權限錯誤）會進入保護不覆寫磁碟，恢復可讀後自動解除並保留原有書籤', async () => {
      const file = workspaceFile('.vscode', 'function-bookmarks.json');
      const diskData = addBookmark(
        setFavorite(emptyStore(), { file: 'app/views.py', path: 'index', kind: 'function' }, true, 4),
        { id: 'disk-existing', file: 'app/views.py', line: 1, label: '磁碟原有書籤' },
      );
      const diskText = serializeStore(diskData);
      await vscode.workspace.fs.createDirectory(workspaceFile('.vscode'));
      await vscode.workspace.fs.writeFile(file, new TextEncoder().encode(diskText));

      const makeLockedError = (code: string) => Object.assign(new Error(`simulated ${code}`), { code });
      const s1 = api.recreateStore();
      s1.suppressStoragePrompt = true;
      const origRead1 = s1.readStoreFile;
      try {
        s1.readStoreFile = async () => {
          throw makeLockedError('EBUSY');
        };
        await s1.init();
        assert.strictEqual(s1.isBroken(folder()), true, '啟動時讀不到應進入保護狀態');
        assert.strictEqual(s1.brokenReason(folder()), 'unreadable', '保護原因應為 unreadable');
        const blocked = await s1.update(folder(), (d) =>
          addBookmark(d, { id: 'should-not-write', file: 'app/views.py', line: 5, label: '不應蓋掉磁碟' }),
        );
        assert.strictEqual(blocked, false, '仍讀不到時 update 應拒絕寫入');
        assert.strictEqual(await readStoreFile(), diskText, '磁碟原有書籤不可被空資料覆寫');

        let firedSymbolsChanged = false;
        const sub = s1.onDidChange((e) => {
          if (e.symbolsChanged) {
            firedSymbolsChanged = true;
          }
        });
        try {
          s1.readStoreFile = origRead1;
          await s1.recheckBroken();
          assert.strictEqual(s1.isBroken(folder()), false, '恢復可讀後 recheckBroken 應解除保護');
          assert.strictEqual(firedSymbolsChanged, true, '解除 unreadable 保護應觸發 symbolsChanged');
          assert.deepStrictEqual(
            s1.bookmarksFor(workspaceFile('app', 'views.py')).map((b) => b.id),
            ['disk-existing'],
          );
          assert.ok(s1.allFavorites().some((f) => f.mark.path === 'index'));
        } finally {
          sub.dispose();
        }
      } finally {
        s1.dispose();
      }

      const s2 = api.recreateStore();
      s2.suppressStoragePrompt = true;
      const origRead2 = s2.readStoreFile;
      try {
        s2.readStoreFile = async () => {
          throw makeLockedError('EACCES');
        };
        await s2.init();
        assert.strictEqual(s2.brokenReason(folder()), 'unreadable');
        s2.readStoreFile = origRead2;
        const wrote = await s2.update(folder(), (d) =>
          addBookmark(d, { id: 'after-unlock', file: 'app/views.py', line: 5, label: '解鎖後新增' }),
        );
        assert.strictEqual(wrote, true, '恢復可讀後 update 應自動解除保護並寫入');
        assert.strictEqual(s2.isBroken(folder()), false);
        assert.deepStrictEqual(
          s2.bookmarksFor(workspaceFile('app', 'views.py')).map((b) => b.id),
          ['disk-existing', 'after-unlock'],
        );
      } finally {
        s2.dispose();
        await vscode.workspace.fs.delete(file).then(undefined, () => undefined);
      }
    });

    it('連續快速並發更新後，磁碟內容必定等於最後一次更新', async () => {
      const count = 15;
      const tasks: Promise<boolean>[] = [];
      for (let i = 1; i <= count; i++) {
        tasks.push(
          api.store.update(folder(), () =>
            addBookmark(emptyStore(), { id: `seq-${i}`, file: 'app/views.py', line: i, label: `版本-${i}` }),
          ),
        );
      }
      await Promise.all(tasks);
      await api.store.flush();

      const diskText = await fsp.readFile(workspaceFile('.vscode', 'function-bookmarks.json').fsPath, 'utf8');
      const parsed = JSON.parse(diskText) as { bookmarks: { id: string }[] };
      assert.deepStrictEqual(parsed.bookmarks.map((b) => b.id), [`seq-${count}`]);
    });

    it('手動把書籤檔還原成前幾版內容時會重新載入，不被 recentWrites 忽略；延後存檔 flush 不遺漏', async () => {
      const storeFile = workspaceFile('.vscode', 'function-bookmarks.json').fsPath;
      await api.store.update(folder(), () => addBookmark(emptyStore(), { id: 'ver-1', file: 'app/views.py', line: 1, label: '第一版' }));
      await api.store.flush();
      const v1Text = await fsp.readFile(storeFile, 'utf8');

      await api.store.update(folder(), () => addBookmark(emptyStore(), { id: 'ver-2', file: 'app/views.py', line: 2, label: '第二版' }));
      await api.store.update(folder(), () => addBookmark(emptyStore(), { id: 'ver-3', file: 'app/views.py', line: 3, label: '第三版' }));
      await api.store.flush();
      assert.strictEqual(api.store.bookmarksFor(workspaceFile('app', 'views.py'))[0].id, 'ver-3');

      await fsp.writeFile(storeFile, v1Text, 'utf8');
      const reloaded = await waitFor(
        () => api.store.bookmarksFor(workspaceFile('app', 'views.py'))[0]?.id,
        (id) => id === 'ver-1',
        { timeoutMs: 15000, label: '外部還原舊版書籤檔後重新載入' },
      );
      assert.strictEqual(reloaded, 'ver-1');

      await api.store.update(
        folder(),
        () => addBookmark(emptyStore(), { id: 'defer-1', file: 'app/views.py', line: 2, label: '延後存檔' }),
        { deferSave: true },
      );
      await api.store.flush();
      assert.ok((await fsp.readFile(storeFile, 'utf8')).includes('defer-1'));
      await api.external.flushPersist();
    }).timeout(30000);
  });

  describe('存放模式切換、個別工作區選擇與錯過搬移提示', () => {
    it('切換 functionBookmarks.storage 設定：偵測來源資料、不悄悄覆蓋目標，支援複製與合併', async () => {
      const cfg = vscode.workspace.getConfiguration('functionBookmarks');
      api.store.suppressStoragePrompt = true;
      api.store.lastStorageSwitch = undefined;
      try {
        await api.store.update(folder(), (d) => addBookmark(d, { id: 'from-file', file: 'app/views.py', line: 1, label: '來自檔案' }));
        await cfg.update('storage', 'workspaceState', vscode.ConfigurationTarget.Workspace);
        const sw1 = await waitFor(() => api.store.lastStorageSwitch, (v) => v?.to === 'workspaceState', '偵測設定切換到 workspaceState');
        assert.strictEqual(sw1?.from, 'file');
        assert.strictEqual(sw1?.targetHadData, false);
        assert.strictEqual(api.store.allBookmarks().length, 0, '尚未確認複製前不主動覆蓋');

        await api.store.migrateStorageData(sw1!.prevData, 'copy');
        assert.deepStrictEqual(api.store.allBookmarks().map((e) => e.bookmark.id), ['from-file']);
        await api.store.update(folder(), (d) => addBookmark(d, { id: 'from-ws', file: 'app/views.py', line: 3, label: '來自工作區狀態' }));

        api.store.lastStorageSwitch = undefined;
        await cfg.update('storage', 'file', vscode.ConfigurationTarget.Workspace);
        const sw2 = await waitFor(() => api.store.lastStorageSwitch, (v) => v?.to === 'file', '偵測設定切回 file');
        assert.strictEqual(sw2?.targetHadData, true);
        assert.deepStrictEqual(api.store.allBookmarks().map((e) => e.bookmark.id), ['from-file']);

        await api.store.migrateStorageData(sw2!.prevData, 'merge');
        assert.deepStrictEqual(api.store.allBookmarks().map((e) => e.bookmark.id).sort(), ['from-file', 'from-ws']);
      } finally {
        await cleanBothStorages(api);
      }
    });

    it('個別專案選擇優先於設定、不改設定；改設定不影響已個別選擇的專案；按 Esc 取消不變更；選跟隨設定後恢復（含 CR-19）', async () => {
      const cfg = vscode.workspace.getConfiguration('functionBookmarks');
      const lastSwitch = () => api.store.lastStorageSwitch;
      api.store.suppressStoragePrompt = true;
      api.store.lastStorageSwitch = undefined;
      try {
        const canceled = await runAndCancelQuickOpen(
          () => vscode.commands.executeCommand<string>('functionBookmarks.chooseStorage'),
          'chooseStorage 取消',
        );
        assert.strictEqual(canceled, undefined);
        assert.strictEqual(api.store.workspaceStorageOverride(), undefined);
        assert.strictEqual(api.store.effectiveStorageMode(), 'file');
        assert.strictEqual(lastSwitch(), undefined);

        await api.store.update(folder(), (d) => addBookmark(d, { id: 'per-ws-file', file: 'app/views.py', line: 1, label: '檔案端書籤' }));
        await api.store.flush();

        const mode1 = await vscode.commands.executeCommand<string>('functionBookmarks.chooseStorage', 'workspaceState');
        assert.strictEqual(mode1, 'workspaceState');
        assert.strictEqual(api.store.workspaceStorageOverride(), 'workspaceState');
        assert.strictEqual(api.store.effectiveStorageMode(), 'workspaceState');
        assert.strictEqual(vscode.workspace.getConfiguration('functionBookmarks').get('storage'), 'file');

        const sw1 = lastSwitch();
        assert.strictEqual(sw1?.from, 'file');
        assert.strictEqual(sw1?.to, 'workspaceState');
        assert.strictEqual(sw1?.targetHadData, false);
        await api.store.migrateStorageData(sw1!.prevData, 'copy');
        await api.store.update(folder(), (d) => addBookmark(d, { id: 'per-ws-only', file: 'app/views.py', line: 3, label: '工作區端書籤' }));

        api.store.lastStorageSwitch = undefined;
        await cfg.update('storage', 'workspaceState', vscode.ConfigurationTarget.Workspace);
        await cfg.update('storage', 'file', vscode.ConfigurationTarget.Workspace);
        await waitFor(() => vscode.workspace.getConfiguration('functionBookmarks').get('storage'), (v) => v === 'file', '設定寫回 file');
        assert.strictEqual(api.store.effectiveStorageMode(), 'workspaceState');
        assert.strictEqual(lastSwitch(), undefined);
        assert.strictEqual(api.store.allBookmarks().length, 2);

        const mode2 = await vscode.commands.executeCommand<string>('functionBookmarks.chooseStorage', 'setting');
        assert.strictEqual(mode2, 'file');
        assert.strictEqual(api.store.workspaceStorageOverride(), undefined);
        const sw2 = lastSwitch();
        assert.strictEqual(sw2?.targetHadData, true);
        await api.store.migrateStorageData(sw2!.prevData, 'merge');
        assert.deepStrictEqual(api.store.allBookmarks().map((e) => e.bookmark.id).sort(), ['per-ws-file', 'per-ws-only']);
      } finally {
        await cleanBothStorages(api);
      }
    });

    it('錯過搬移提示重開再提示；選保持空白後不再提示；再次切換重置紀錄並可複製', async () => {
      api.store.suppressStoragePrompt = true;
      try {
        await api.store.update(folder(), (d) => addBookmark(d, { id: 'missed-bm', file: 'app/views.py', line: 2, label: '別弄丟我' }));
        await api.store.flush();
        await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'workspaceState');
        assert.strictEqual(api.store.allBookmarks().length, 0);

        const reopened1 = api.recreateStore();
        reopened1.suppressStoragePrompt = true;
        try {
          await reopened1.init();
          const found1 = await reopened1.checkOppositeStorage();
          assert.ok(found1 && found1.from === 'file' && found1.to === 'workspaceState' && found1.data.size === 1);
          await reopened1.applyOppositeStorageChoice(found1, 'keep');
        } finally {
          reopened1.dispose();
        }

        const reopened2 = api.recreateStore();
        reopened2.suppressStoragePrompt = true;
        try {
          await reopened2.init();
          assert.strictEqual(await reopened2.checkOppositeStorage(), undefined, '選保持空白後重開不應再提示');
        } finally {
          reopened2.dispose();
        }

        await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'file');
        await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'workspaceState');
        const reopened3 = api.recreateStore();
        reopened3.suppressStoragePrompt = true;
        try {
          await reopened3.init();
          const found3 = await reopened3.checkOppositeStorage();
          assert.ok(found3, '重新切換後應重置保持空白紀錄');
          await reopened3.applyOppositeStorageChoice(found3, 'copy');
          assert.deepStrictEqual(reopened3.allBookmarks().map((e) => e.bookmark.id), ['missed-bm']);
        } finally {
          reopened3.dispose();
        }
      } finally {
        await cleanBothStorages(api);
      }
    });

    it('複製／合併後清光書籤重開不再復活；另一邊內容變動後會再提示（雙向皆適用）', async () => {
      api.store.suppressStoragePrompt = true;
      try {
        await api.store.update(folder(), (d) => addBookmark(d, { id: 'f-v1', file: 'app/views.py', line: 1, label: '檔案端 v1' }));
        await api.store.flush();
        await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'workspaceState');
        await api.store.migrateStorageData(api.store.lastStorageSwitch!.prevData, 'copy');
        await api.store.update(folder(), () => emptyStore());

        const reopened1 = api.recreateStore();
        reopened1.suppressStoragePrompt = true;
        try {
          await reopened1.init();
          assert.strictEqual(await reopened1.checkOppositeStorage(), undefined);
        } finally {
          reopened1.dispose();
        }

        const updatedFileData = addBookmark(
          addBookmark(emptyStore(), { id: 'f-v1', file: 'app/views.py', line: 1, label: '檔案端 v1' }),
          { id: 'f-v2', file: 'app/views.py', line: 4, label: '檔案端 v2' },
        );
        await vscode.workspace.fs.writeFile(
          workspaceFile('.vscode', 'function-bookmarks.json'),
          new TextEncoder().encode(serializeStore(updatedFileData)),
        );
        const reopened2 = api.recreateStore();
        reopened2.suppressStoragePrompt = true;
        try {
          await reopened2.init();
          const foundChanged = await reopened2.checkOppositeStorage();
          assert.ok(foundChanged);
          assert.deepStrictEqual([...foundChanged.data.values()][0].bookmarks.map((b) => b.id).sort(), ['f-v1', 'f-v2']);
          await reopened2.applyOppositeStorageChoice(foundChanged, 'keep');
          assert.strictEqual(await reopened2.checkOppositeStorage(), undefined);
        } finally {
          reopened2.dispose();
        }

        await api.store.update(folder(), (d) => addBookmark(d, { id: 'ws-v1', file: 'app/views.py', line: 2, label: '工作區端 v1' }));
        await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'file');
        await api.store.migrateStorageData(api.store.lastStorageSwitch!.prevData, 'merge');
        await api.store.update(folder(), () => emptyStore());
        await api.store.flush();
        const reopened3 = api.recreateStore();
        reopened3.suppressStoragePrompt = true;
        try {
          await reopened3.init();
          assert.strictEqual(reopened3.effectiveStorageMode(), 'file');
          assert.strictEqual(await reopened3.checkOppositeStorage(), undefined);
        } finally {
          reopened3.dispose();
        }
      } finally {
        await cleanBothStorages(api);
      }
    });

    it('選擇存放位置 QuickPick：同時標示目前選項與實際生效的存放端', async () => {
      const cfg = vscode.workspace.getConfiguration('functionBookmarks');
      const cur = vscode.l10n.t('current');
      const active = vscode.l10n.t('active');
      api.store.suppressStoragePrompt = true;
      try {
        const descByValue = () => new Map(api.store.storagePickItems().map((i) => [i.value, i.description]));

        await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'setting');
        await cfg.update('storage', 'file', vscode.ConfigurationTarget.Workspace);
        await waitFor(() => api.store.effectiveStorageMode(), (v) => v === 'file', '切換成 file');
        assert.deepStrictEqual([descByValue().get('file'), descByValue().get('workspaceState'), descByValue().get('setting')], [active, undefined, cur]);

        await cfg.update('storage', 'workspaceState', vscode.ConfigurationTarget.Workspace);
        await waitFor(() => api.store.effectiveStorageMode(), (v) => v === 'workspaceState', '切換成 workspaceState');
        assert.deepStrictEqual([descByValue().get('file'), descByValue().get('workspaceState'), descByValue().get('setting')], [undefined, active, cur]);

        await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'file');
        assert.deepStrictEqual(
          [descByValue().get('file'), descByValue().get('workspaceState'), descByValue().get('setting')],
          [`${cur} · ${active}`, undefined, undefined],
        );

        await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'workspaceState');
        assert.deepStrictEqual(
          [descByValue().get('file'), descByValue().get('workspaceState'), descByValue().get('setting')],
          [undefined, `${cur} · ${active}`, undefined],
        );
      } finally {
        await cleanBothStorages(api);
      }
    });

    it('合併後兩端存放位置內容一致（file → workspaceState 與 workspaceState → file）、啟動時複製後一致，且書籤檔不存在時不新建', async () => {
      api.store.suppressStoragePrompt = true;
      const fnKey = { file: 'app/views.py', path: 'index', kind: 'function' as const };
      try {
        await api.store.update(folder(), (d) => {
          let next = addBookmark(d, { id: 'f-only', file: 'app/views.py', line: 1, label: '檔案端獨有' });
          next = setFavorite(next, fnKey, true, 0);
          return setNote(next, fnKey, '檔案端備註');
        });
        await api.store.flush();

        await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'workspaceState');
        await api.store.update(folder(), (d) => {
          let next = addBookmark(d, { id: 'ws-only', file: 'app/views.py', line: 4, label: '工作區端獨有' });
          return setAlias(next, fnKey, '工作區端別名', 'index');
        });
        await api.store.migrateStorageData(api.store.lastStorageSwitch!.prevData, 'merge');

        const fileAfter1 = await api.store.readFromStorage(folder(), 'file');
        const wsAfter1 = await api.store.readFromStorage(folder(), 'workspaceState');
        assert.ok(fileAfter1 && wsAfter1);
        assert.strictEqual(serializeStore(fileAfter1), serializeStore(wsAfter1), 'file → workspaceState 合併後兩端內容應完全相同');
        assert.deepStrictEqual(fileAfter1.bookmarks.map((b) => b.id).sort(), ['f-only', 'ws-only']);
        assert.strictEqual(fileAfter1.symbols.find((m) => m.path === 'index')?.favorite, true);
        assert.strictEqual(fileAfter1.symbols.find((m) => m.path === 'index')?.alias, '工作區端別名');
        assert.strictEqual(fileAfter1.symbols.find((m) => m.path === 'index')?.note, '檔案端備註');

        await api.store.update(folder(), (d) => addBookmark(d, { id: 'ws-extra', file: 'app/views.py', line: 6, label: '工作區新增' }));
        await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'file');
        await api.store.update(folder(), (d) => addBookmark(d, { id: 'file-extra', file: 'app/views.py', line: 8, label: '檔案端新增' }));
        await api.store.flush();
        await api.store.migrateStorageData(api.store.lastStorageSwitch!.prevData, 'merge');
        await api.store.flush();

        const fileAfter2 = await api.store.readFromStorage(folder(), 'file');
        const wsAfter2 = await api.store.readFromStorage(folder(), 'workspaceState');
        assert.ok(fileAfter2 && wsAfter2);
        assert.strictEqual(serializeStore(fileAfter2), serializeStore(wsAfter2), 'workspaceState → file 合併後兩端內容應完全相同');
        assert.deepStrictEqual(wsAfter2.bookmarks.map((b) => b.id).sort(), ['f-only', 'file-extra', 'ws-extra', 'ws-only']);
        assert.strictEqual(await readStoreFile(), serializeStore(wsAfter2));

        await cleanBothStorages(api);
        api.store.suppressStoragePrompt = true;
        await api.store.update(folder(), (d) => addBookmark(d, { id: 'startup-file', file: 'app/views.py', line: 1, label: '啟動檔案書籤' }));
        await api.store.flush();
        await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'workspaceState');

        const reopened = api.recreateStore();
        reopened.suppressStoragePrompt = true;
        try {
          await reopened.init();
          const found = await reopened.checkOppositeStorage();
          assert.ok(found);
          await reopened.update(folder(), (d) => addBookmark(d, { id: 'startup-ws', file: 'app/views.py', line: 3, label: '提示期間新增' }));
          await reopened.applyOppositeStorageChoice(found, 'copy');

          const fileAfterCopy = await reopened.readFromStorage(folder(), 'file');
          const wsAfterCopy = await reopened.readFromStorage(folder(), 'workspaceState');
          assert.ok(fileAfterCopy && wsAfterCopy);
          assert.strictEqual(serializeStore(fileAfterCopy), serializeStore(wsAfterCopy), '啟動時複製後兩端內容應相同');
          assert.deepStrictEqual(fileAfterCopy.bookmarks.map((b) => b.id).sort(), ['startup-file', 'startup-ws']);
        } finally {
          reopened.dispose();
        }

        await cleanBothStorages(api);
        api.store.suppressStoragePrompt = true;
        await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'workspaceState');
        const storeUri = workspaceFile('.vscode', 'function-bookmarks.json');
        assert.strictEqual(await fileExists(storeUri), false, '前置確認書籤檔不存在');

        const fakePrev = new Map([[uriKey(folder().uri), addBookmark(emptyStore(), { id: 'no-create', file: 'app/views.py', line: 2, label: '不新建檔' })]]);
        await api.store.migrateStorageData(fakePrev, 'merge');
        assert.deepStrictEqual(api.store.allBookmarks().map((e) => e.bookmark.id), ['no-create']);
        assert.strictEqual(await fileExists(storeUri), false, '書籤檔原本不存在時，同步不可新建檔案');
      } finally {
        await cleanBothStorages(api);
      }
    });

    it('切到 file 時書籤檔是壞的：合併不寫入、不同步另一端、不記為已處理', async () => {
      const storePath = workspaceFile('.vscode', 'function-bookmarks.json').fsPath;
      api.store.suppressStoragePrompt = true;
      try {
        await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'workspaceState');
        await api.store.update(folder(), (d) => addBookmark(d, { id: 'ws-keep', file: 'app/views.py', line: 2, label: '工作區端' }));
        const wsBefore = await api.store.readFromStorage(folder(), 'workspaceState');
        await fsp.mkdir(workspaceFile('.vscode').fsPath, { recursive: true });
        await fsp.writeFile(storePath, '{ broken', 'utf8');

        await vscode.commands.executeCommand('functionBookmarks.chooseStorage', 'file');
        assert.ok(api.store.isBroken(folder()), '切到 file 後應偵測到壞檔');
        await api.store.migrateStorageData(api.store.lastStorageSwitch!.prevData, 'merge');

        assert.strictEqual(await fsp.readFile(storePath, 'utf8'), '{ broken', '壞檔不可被覆寫');
        assert.strictEqual(serializeStore((await api.store.readFromStorage(folder(), 'workspaceState'))!), serializeStore(wsBefore!), '另一端維持原樣');
        assert.strictEqual(api.store.isOppositeSourceHandled(folder(), 'file', hashStoreData(wsBefore!)), false, '沒合併成功不可記為已處理');
      } finally {
        await fsp.rm(storePath, { force: true });
        await cleanBothStorages(api);
      }
    });
  });

  describe('啟動效能與計時紀錄', () => {
    it('啟動記錄各階段耗時、背景檢查另一端存放不阻擋 activate.total，且函式書籤寫入後立即可見', async () => {
      const phases = api.startupTimings.map((t) => t.phase);
      assert.ok(phases.includes('store.init'));
      assert.ok(phases.includes('branches.refresh'));
      const total = api.startupTimings.find((t) => t.phase === 'activate.total');
      const opposite = api.startupTimings.find((t) => t.phase === 'storage.checkOpposite');
      assert.ok(total && opposite);
      assert.ok(opposite.atMs >= total.atMs, 'storage.checkOpposite 應在 activate.total 之後於背景執行');

      await api.store.update(folder(), (d) => setFavorite(d, { file: 'app/views.py', path: 'index', kind: 'function' }, true, 1));
      assert.strictEqual(api.favorites.all.length, 1, '寫入 store 後立即可見函式書籤');
      await api.favorites.whenReady();
      assert.strictEqual(api.favorites.all[0].status, 'ok');
    });
  });

  describe('延後存檔與 CLI 並發修改的三方合併', () => {
    const tmpRel = 'app/tmp_cli_merge.py';
    const tmpUri = () => workspaceFile('app', 'tmp_cli_merge.py');
    const BASE_LINES = [
      'def run_task():',
      '    step_one = 1',
      '    step_two = 2',
      '    step_three = 3',
      '    step_four = 4',
      '    step_five = 5',
      '    step_six = 6',
      '    step_seven = 7',
      '    step_eight = 8',
      '    step_nine = 9',
      '    step_ten = 10',
      '    return step_ten',
    ];

    async function cli(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
      let out = '';
      let err = '';
      const root = folder().uri.fsPath;
      const code = await runCli(argv, {
        cwd: root,
        root,
        out: (t) => (out += `${t}\n`),
        err: (t) => (err += `${t}\n`),
      });
      assert.strictEqual(code, 0, `CLI 指令失敗：${argv.join(' ')}\n${err}`);
      return { code, out, err };
    }

    async function readDiskStore() {
      const raw = await readStoreFile();
      assert.ok(raw, '磁碟上應有書籤檔');
      const parsed = parseStore(raw);
      assert.ok(parsed, '磁碟上的書籤檔應為合法 JSON');
      return parsed;
    }

    async function prepareDirtyEditor(
      initial: { id: string; line: number; label: string }[],
    ): Promise<vscode.TextEditor> {
      await fsp.writeFile(tmpUri().fsPath, BASE_LINES.join('\n') + '\n', 'utf8');
      await api.store.update(folder(), () =>
        initial.reduce(
          (acc, item) =>
            addBookmark(acc, {
              id: item.id,
              file: tmpRel,
              line: item.line,
              label: item.label,
              anchor: makeAnchor(BASE_LINES, item.line),
            }),
          emptyStore(),
        ),
      );
      await api.store.flush();
      await api.external.idle();

      const editor = await open(tmpUri(), api);
      const lastLine = editor.document.lineCount - 1;
      const lastPos = editor.document.lineAt(lastLine).range.end;
      assert.ok(await editor.edit((eb) => eb.insert(lastPos, '  # dirty')));
      await waitFor(() => editor.document.isDirty, (v) => v, '文件進入 dirty 狀態');
      await api.external.idle();
      await api.store.flush();
      return editor;
    }

    async function closeDirtyEditors(): Promise<void> {
      while (vscode.window.activeTextEditor) {
        await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      }
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await waitFor(
        () => vscode.window.tabGroups.all.reduce((n, g) => n + g.tabs.length, 0),
        (n) => n === 0,
        '關閉暫存編輯器分頁',
      );
      await api.external.idle();
    }

    afterEach(async () => {
      await closeDirtyEditors();
      await fsp.rm(tmpUri().fsPath, { force: true });
      await fsp.rm(workspaceFile('.vscode', 'function-bookmarks.json').fsPath, { force: true });
      await resetWorkspace(api, { closeEditors: true });
    });

    it('延後存檔期間 CLI 新增、改名、刪除皆保留，且編輯器平移後的行號一併合併', async () => {
      const editor = await prepareDirtyEditor([
        { id: 'bm-keep', line: 3, label: '保留' },
        { id: 'bm-rename', line: 5, label: '原本名稱' },
        { id: 'bm-del', line: 7, label: '待刪' },
      ]);

      assert.ok(await editor.edit((eb) => eb.insert(new vscode.Position(0, 0), '# ins 1\n# ins 2\n')));
      await waitFor(
        () => api.store.bookmarksFor(tmpUri()).map((b) => [b.id, b.line]),
        (rows) =>
          rows.some(([id, line]) => id === 'bm-keep' && line === 5) &&
          rows.some(([id, line]) => id === 'bm-rename' && line === 7) &&
          rows.some(([id, line]) => id === 'bm-del' && line === 9),
        '記憶體中書籤已往下平移 2 行',
      );

      await cli('add', `${tmpRel}:11`, '--line', '--label', 'AI 新增');
      await cli('set', 'bm-rename', '--label', 'AI 改名');
      await cli('remove', 'bm-del');

      const afterCliDisk = await readDiskStore();
      assert.ok(afterCliDisk.bookmarks.some((b) => b.label === 'AI 新增'), 'CLI 新增應已寫入磁碟');
      assert.strictEqual(afterCliDisk.bookmarks.find((b) => b.id === 'bm-rename')?.label, 'AI 改名', 'CLI 改名應已寫入磁碟');
      assert.strictEqual(afterCliDisk.bookmarks.find((b) => b.id === 'bm-del'), undefined, 'CLI 刪除應已寫入磁碟');

      await api.store.flush();

      const diskFinal = await readDiskStore();
      const diskKeep = diskFinal.bookmarks.find((b) => b.id === 'bm-keep');
      const diskRename = diskFinal.bookmarks.find((b) => b.id === 'bm-rename');
      const diskAdded = diskFinal.bookmarks.find((b) => b.label === 'AI 新增');
      assert.strictEqual(diskKeep?.line, 5, '磁碟應保留 bm-keep 平移後行號');
      assert.strictEqual(diskRename?.line, 7, '磁碟應保留 bm-rename 平移後行號');
      assert.strictEqual(diskRename?.label, 'AI 改名', '磁碟應保留 CLI 改的新名稱');
      assert.strictEqual(diskAdded?.line, 10, '磁碟應保留 CLI 新增的書籤且不被平移');
      assert.strictEqual(diskFinal.bookmarks.find((b) => b.id === 'bm-del'), undefined, 'CLI 刪掉的書籤不可復活');

      await waitFor(
        () => api.store.bookmarksFor(tmpUri()),
        (list) =>
          list.find((b) => b.id === 'bm-keep')?.line === 5 &&
          list.find((b) => b.id === 'bm-rename')?.line === 7 &&
          list.find((b) => b.id === 'bm-rename')?.label === 'AI 改名' &&
          list.find((b) => b.label === 'AI 新增')?.line === 10 &&
          !list.some((b) => b.id === 'bm-del'),
        { label: '記憶體與磁碟合併結果一致', timeoutMs: 10000 },
      );
    }).timeout(30000);

    it('衝突：延後存檔期間 CLI 明確移動同一筆取 CLI 行號（決定 1）；CLI 刪除正被平移的書籤維持刪除（決定 2）', async () => {
      const editor1 = await prepareDirtyEditor([{ id: 'bm-conflict', line: 3, label: '衝突目標' }]);
      assert.ok(await editor1.edit((eb) => eb.insert(new vscode.Position(0, 0), '# ins 1\n# ins 2\n')));
      await waitFor(
        () => api.store.bookmarksFor(tmpUri()).find((b) => b.id === 'bm-conflict')?.line,
        (l) => l === 5,
        '決定 1：記憶體中書籤已平移到第 5 行',
      );
      await cli('set', 'bm-conflict', '--line', '2');
      assert.strictEqual((await readDiskStore()).bookmarks.find((b) => b.id === 'bm-conflict')?.line, 1, 'CLI 已把書籤移到 0-based 第 1 行');

      await api.store.flush();
      assert.strictEqual((await readDiskStore()).bookmarks.find((b) => b.id === 'bm-conflict')?.line, 1, '決定 1：磁碟以 CLI 行號為準');
      assert.strictEqual(api.store.bookmarksFor(tmpUri()).find((b) => b.id === 'bm-conflict')?.line, 1, '決定 1：記憶體以 CLI 行號為準');

      await closeDirtyEditors();
      const editor2 = await prepareDirtyEditor([
        { id: 'bm-vanish', line: 3, label: '將被 CLI 刪掉' },
        { id: 'bm-stay', line: 6, label: '保留平移' },
      ]);
      assert.ok(await editor2.edit((eb) => eb.insert(new vscode.Position(0, 0), '# ins 1\n# ins 2\n')));
      await waitFor(
        () => api.store.bookmarksFor(tmpUri()).map((b) => [b.id, b.line]),
        (rows) => rows.some(([id, line]) => id === 'bm-vanish' && line === 5) && rows.some(([id, line]) => id === 'bm-stay' && line === 8),
        '決定 2：記憶體中兩筆書籤皆已平移',
      );
      await cli('remove', 'bm-vanish');
      assert.strictEqual((await readDiskStore()).bookmarks.find((b) => b.id === 'bm-vanish'), undefined, 'CLI 已從磁碟刪掉 bm-vanish');

      await api.store.flush();
      const disk2 = await readDiskStore();
      assert.strictEqual(disk2.bookmarks.find((b) => b.id === 'bm-vanish'), undefined, '決定 2：磁碟維持刪除不復活');
      assert.strictEqual(disk2.bookmarks.find((b) => b.id === 'bm-stay')?.line, 8, '另一筆平移書籤保留');
      assert.strictEqual(api.store.bookmarksFor(tmpUri()).find((b) => b.id === 'bm-vanish'), undefined, '決定 2：記憶體維持刪除不復活');
      assert.strictEqual(api.store.bookmarksFor(tmpUri()).find((b) => b.id === 'bm-stay')?.line, 8);
    }).timeout(30000);

    it('延後存檔期間外部把書籤檔寫壞 → flush 不覆寫壞檔且進入 broken 保護狀態', async () => {
      const editor = await prepareDirtyEditor([{ id: 'bm-protect', line: 3, label: '壞檔保護' }]);
      assert.ok(await editor.edit((eb) => eb.insert(new vscode.Position(0, 0), '# ins 1\n# ins 2\n')));
      await waitFor(
        () => api.store.bookmarksFor(tmpUri()).find((b) => b.id === 'bm-protect')?.line,
        (l) => l === 5,
        '記憶體中書籤已平移',
      );

      const storePath = workspaceFile('.vscode', 'function-bookmarks.json').fsPath;
      await fsp.writeFile(storePath, '{ broken json', 'utf8');

      await api.store.flush();
      assert.strictEqual(await fsp.readFile(storePath, 'utf8'), '{ broken json', '壞檔絕不可被延後存檔覆寫');
      assert.strictEqual(api.store.isBroken(folder()), true, '應進入 broken 保護狀態');
      assert.strictEqual(api.store.brokenReason(folder()), 'invalid');
    }).timeout(30000);

    it('writeNow 寫前重讀前兩次讀到空字串、第三次讀回真實內容時，不會誤刪磁碟原有書籤', async () => {
      await api.store.update(folder(), () =>
        addBookmark(
          addBookmark(emptyStore(), { id: 'keep-1', file: 'app/views.py', line: 1, label: '原有書籤 1' }),
          { id: 'keep-2', file: 'app/views.py', line: 3, label: '原有書籤 2' },
        ),
      );
      await api.store.flush();
      await new Promise((r) => setTimeout(r, 250));

      const origRead = api.store.readStoreFile;
      let injecting = false;
      let preWriteCalls = 0;
      api.store.readStoreFile = async (uri) => {
        if (injecting) {
          preWriteCalls++;
          if (preWriteCalls <= 2) {
            return '';
          }
        }
        return origRead(uri);
      };
      try {
        injecting = true;
        await api.store.update(folder(), (d) =>
          addBookmark(d, { id: 'added-after-retry', file: 'app/views.py', line: 5, label: '重試後新增' }),
        );
        await api.store.flush();
      } finally {
        api.store.readStoreFile = origRead;
      }

      assert.ok(preWriteCalls >= 3, `writeNow 寫前重讀應重試至第 3 次（實際：${preWriteCalls}）`);
      const diskAfter = await readDiskStore();
      assert.deepStrictEqual(
        diskAfter.bookmarks.map((b) => b.id).sort(),
        ['added-after-retry', 'keep-1', 'keep-2'],
        '磁碟上原有書籤不可因短暫讀到空字串而被三方合併刪光',
      );
      assert.deepStrictEqual(
        api.store.bookmarksFor(workspaceFile('app', 'views.py')).map((b) => b.id).sort(),
        ['added-after-retry', 'keep-1', 'keep-2'],
        '記憶體中也應保留原有書籤與新書籤',
      );
    }).timeout(30000);
  });

  describe('存檔失敗退避重試與前景磁碟同步', () => {
    it('存檔失敗時保留記憶體資料、發出變更事件、不拋未處理例外且退避重試成功寫回磁碟', async () => {
      const storePath = workspaceFile('.vscode', 'function-bookmarks.json').fsPath;
      const s = api.recreateStore();
      s.suppressStoragePrompt = true;
      s.saveRetryDelaysMs = [80, 120, 150];
      await s.init();
      let changeCount = 0;
      const sub = s.onDidChange(() => {
        changeCount++;
      });
      try {
        const origWrite = s.writeStoreFile;
        const origRead = s.readStoreFile;
        let failWrite = true;
        let writeAttempts = 0;
        s.writeStoreFile = async (file, text) => {
          writeAttempts++;
          if (failWrite) {
            throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
          }
          await origWrite(file, text);
        };

        const ok = await s.update(folder(), (d) =>
          addBookmark(d, { id: 'retry-bm', file: 'app/views.py', line: 2, label: '待重試存檔' }),
        );
        assert.strictEqual(ok, true, '寫入失敗時資料留在記憶體，update 應回傳 true');
        assert.ok(changeCount > 0, '寫入失敗時仍應發出變更事件');
        assert.strictEqual(s.saveWarningCount, 1, '連續失敗首次應提示一次');
        assert.ok(
          s.bookmarksFor(workspaceFile('app', 'views.py')).some((b) => b.id === 'retry-bm'),
          '資料應留在記憶體',
        );

        await s.flush();
        await new Promise((r) => setTimeout(r, 250));
        assert.ok(writeAttempts >= 2, '失敗後應自動重試');
        assert.strictEqual(s.saveWarningCount, 1, '同一次連續失敗期間只提示一次');

        failWrite = false;
        await waitFor(
          async () => {
            try {
              return await fsp.readFile(storePath, 'utf8');
            } catch {
              return '';
            }
          },
          (text) => text.includes('retry-bm'),
          { label: '自動重試寫回磁碟', timeoutMs: 8000 },
        );

        let failRead = true;
        s.readStoreFile = async (file) => {
          if (failRead) {
            throw Object.assign(new Error('resource busy'), { code: 'EBUSY' });
          }
          return origRead(file);
        };
        const ok2 = await s.update(folder(), (d) =>
          addBookmark(d, { id: 'retry-read-bm', file: 'app/views.py', line: 4, label: '讀檔失敗重試' }),
        );
        assert.strictEqual(ok2, true);
        assert.strictEqual(s.saveWarningCount, 2, '成功後再次失敗（含讀檔失敗）應重新提示一次');
        failRead = false;
        await waitFor(
          async () => {
            try {
              return await fsp.readFile(storePath, 'utf8');
            } catch {
              return '';
            }
          },
          (text) => text.includes('retry-read-bm'),
          { label: '讀檔失敗恢復後自動重試寫回磁碟', timeoutMs: 8000 },
        );
      } finally {
        sub.dispose();
        s.dispose();
        await fsp.rm(storePath, { recursive: true, force: true });
      }
    }).timeout(20000);

    it('存檔失敗等待重試時，外部新增又刪除的書籤不會被寫回去，畫面也會更新', async () => {
      const storePath = workspaceFile('.vscode', 'function-bookmarks.json').fsPath;
      const views = workspaceFile('app', 'views.py');
      const s = api.recreateStore();
      s.suppressStoragePrompt = true;
      s.saveRetryDelaysMs = [60000];
      await s.init();
      const origWrite = s.writeStoreFile;
      const origRead = s.readStoreFile;
      let shown: string[] = [];
      const sub = s.onDidChange(() => {
        shown = s.bookmarksFor(views).map((b) => b.id).sort();
      });
      const add = (id: string, line: number) => s.update(folder(), (d) => addBookmark(d, { id, file: 'app/views.py', line, label: id }));
      try {
        await add('mine-1', 1);
        const base = parseStore((await origRead(vscode.Uri.file(storePath))))!;
        let disk = serializeStore(addBookmark(base, { id: 'outside', file: 'app/views.py', line: 3, label: '外部新增' }));
        s.readStoreFile = async () => disk;
        s.writeStoreFile = () => Promise.reject(Object.assign(new Error('denied'), { code: 'EACCES' }));
        await add('mine-2', 5);
        assert.deepStrictEqual(shown, ['mine-1', 'mine-2', 'outside'], '寫入失敗時，合併進來的外部書籤也要顯示');

        disk = serializeStore(base);
        s.writeStoreFile = async (_file, text) => {
          disk = text;
        };
        await add('mine-3', 7);
        assert.deepStrictEqual(parseStore(disk)!.bookmarks!.map((b) => b.id).sort(), ['mine-1', 'mine-2', 'mine-3']);
        assert.deepStrictEqual(shown, ['mine-1', 'mine-2', 'mine-3']);
      } finally {
        s.readStoreFile = origRead;
        s.writeStoreFile = origWrite;
        sub.dispose();
        s.dispose();
        await fsp.rm(storePath, { force: true });
      }
    }).timeout(20000);

    it('關閉視窗之後存檔失敗，不再跳出警告或排重試', async () => {
      const s = api.recreateStore();
      s.suppressStoragePrompt = true;
      await s.init();
      let fail: (err: Error) => void = () => undefined;
      s.writeStoreFile = () => new Promise<void>((_, reject) => (fail = reject));
      const saving = s.update(folder(), (d) => addBookmark(d, { id: 'late', file: 'app/views.py', line: 1 }));
      await waitFor(() => fail.length, (n) => n === 1, '開始寫入');
      s.dispose();
      fail(Object.assign(new Error('denied'), { code: 'EACCES' }));
      await saving;
      assert.strictEqual(s.saveWarningCount, 0);
    }).timeout(20000);

    it('較早開始、較晚讀完的舊結果不會蓋掉新內容', async () => {
      const file = workspaceFile('.vscode', 'function-bookmarks.json');
      const text = serializeStore(addBookmark(emptyStore(), { id: 'newer', file: 'app/views.py', line: 1 }));
      const store = api.recreateStore();
      try {
        await store.init();
        const read = store.readStoreFile;
        let release!: () => void;
        const stuck = new Promise<void>((resolve) => (release = resolve));
        store.readStoreFile = async () => {
          store.readStoreFile = async () => text;
          await stuck;
          return serializeStore(emptyStore());
        };
        const load = (store as unknown as { load(folder: vscode.WorkspaceFolder): Promise<boolean> }).load.bind(store);
        const older = load(folder());
        assert.strictEqual(await load(folder()), true);
        release();
        assert.strictEqual(await older, false);
        assert.deepStrictEqual(store.bookmarksFor(workspaceFile('app', 'views.py')).map((b) => b.id), ['newer']);
        store.readStoreFile = read;
      } finally {
        store.dispose();
        await vscode.workspace.fs.delete(file).then(undefined, () => undefined);
      }
    });

    it('編輯器漏掉檔案變更通知時，過一下會自己發現 CLI 新增的書籤', async () => {
      const store = api.recreateStore();
      store.lateCheckDelaysMs = [300];
      try {
        await vscode.workspace.fs.delete(workspaceFile('.vscode'), { recursive: true }).then(undefined, () => undefined);
        await store.init();
        (store as unknown as { watchers: vscode.Disposable[] }).watchers.forEach((w) => w.dispose());
        const root = folder().uri.fsPath;
        assert.strictEqual(await runCli(['add', 'app/views.py:3'], { cwd: root, root, out: () => undefined, err: () => undefined }), 0);
        await waitFor(() => store.bookmarksFor(workspaceFile('app', 'views.py')).map((b) => b.line), (lines) => lines.includes(2), '自己發現書籤');
      } finally {
        store.dispose();
      }
    });

    it('視窗回到前景比對磁碟書籤檔：外部變動補載入、內容相同不重繪、存檔進行中不干擾', async () => {
      const s = api.recreateStore();
      s.suppressStoragePrompt = true;
      await s.init();
      const origRead = s.readStoreFile;
      let virtualDisk: string | undefined;
      s.readStoreFile = async (uri) => {
        if (virtualDisk !== undefined) {
          return virtualDisk;
        }
        return origRead(uri);
      };
      let changes = 0;
      const sub = s.onDidChange(() => {
        changes++;
      });
      try {
        await s.update(folder(), (d) =>
          addBookmark(d, { id: 'focus-v1', file: 'app/views.py', line: 1, label: '第一版' }),
        );
        await s.flush();
        changes = 0;

        await s.checkOnFocus();
        assert.strictEqual(changes, 0, '磁碟內容相同時不可觸發重繪');

        const externalData = addBookmark(emptyStore(), { id: 'focus-ext', file: 'app/views.py', line: 3, label: '漏通知的新書籤' });
        virtualDisk = serializeStore(externalData);
        await s.checkOnFocus();
        assert.strictEqual(changes, 1, '磁碟內容不同時應重新載入並通知變更');
        assert.deepStrictEqual(
          s.bookmarksFor(workspaceFile('app', 'views.py')).map((b) => b.id),
          ['focus-ext'],
        );

        changes = 0;
        await s.checkOnFocus();
        assert.strictEqual(changes, 0, '再次回到前景且無變更時不可重繪');

        await s.update(
          folder(),
          (d) => addBookmark(d, { id: 'focus-local-pending', file: 'app/views.py', line: 5, label: '待存檔變更' }),
          { deferSave: true },
        );
        virtualDisk = serializeStore(addBookmark(emptyStore(), { id: 'focus-other', file: 'app/views.py', line: 7, label: '干擾內容' }));
        changes = 0;
        await s.checkOnFocus();
        assert.strictEqual(changes, 0, '有存檔排程或進行中時不可干擾');
        assert.ok(
          s.bookmarksFor(workspaceFile('app', 'views.py')).some((b) => b.id === 'focus-local-pending'),
          '待存檔的本機變更應保留',
        );
      } finally {
        sub.dispose();
        s.dispose();
        await fsp.rm(workspaceFile('.vscode', 'function-bookmarks.json').fsPath, { force: true });
      }
    }).timeout(20000);
  });
});
