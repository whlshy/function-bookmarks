import * as assert from 'assert';
import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { FileLockTimeoutError, lockFilePathFor, withFileLock } from '../../src/core/fileLock';
import { run } from '../../src/cli/run';

const patchable = require('fs/promises') as { rm: typeof fsp.rm; stat: typeof fsp.stat; open: typeof fsp.open };

describe('檔案鎖（withFileLock）', () => {
  let dir: string;
  let lockDir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-lock-target-'));
    lockDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-lock-dir-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(lockDir, { recursive: true, force: true });
  });

  it('鎖檔放在暫存目錄而非目標專案內，釋放後會清除且不誤刪他人的鎖', async () => {
    const target = path.join(dir, '.vscode', 'function-bookmarks.json');
    const lockPath = await lockFilePathFor(target, lockDir);
    assert.strictEqual(path.dirname(lockPath), lockDir);
    assert.strictEqual(fs.existsSync(path.join(dir, '.vscode')), false);

    await withFileLock(
      target,
      async () => {
        assert.strictEqual(fs.existsSync(lockPath), true);
        const content = await fsp.readFile(lockPath, 'utf8');
        assert.ok(content.startsWith(`${process.pid}:`), content);
      },
      { lockDir },
    );
    assert.strictEqual(fs.existsSync(lockPath), false);

    await withFileLock(
      target,
      async () => {
        await fsp.writeFile(lockPath, '999999:someone-else', 'utf8');
      },
      { lockDir },
    );
    assert.strictEqual(await fsp.readFile(lockPath, 'utf8'), '999999:someone-else');
  });

  it('殘留超過時限的鎖會被接手，且多個等待者不會同時接手並進入臨界區', async () => {
    const target = path.join(dir, 'store.json');
    const lockPath = await lockFilePathFor(target, lockDir);
    await fsp.writeFile(lockPath, '111111:dead-process', 'utf8');
    const past = new Date(Date.now() - 20000);
    await fsp.utimes(lockPath, past, past);

    let active = 0;
    let maxActive = 0;
    const order: number[] = [];

    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        withFileLock(
          target,
          async () => {
            active++;
            maxActive = Math.max(maxActive, active);
            order.push(i);
            await new Promise((r) => setTimeout(r, 25));
            active--;
          },
          { lockDir, staleMs: 10000, timeoutMs: 5000, retryMinMs: 5, retryMaxMs: 15 },
        ),
      ),
    );

    assert.strictEqual(maxActive, 1, '同一時間只允許一個程序持有鎖');
    assert.strictEqual(order.length, 6);
    assert.strictEqual(fs.existsSync(lockPath), false);
  });

  it('殘留的鎖沒有權限移除時，不會永遠卡住', async () => {
    const target = path.join(dir, 'store.json');
    const lockPath = await lockFilePathFor(target, lockDir);
    await fsp.writeFile(lockPath, '111111:other-user', 'utf8');
    const past = new Date(Date.now() - 20000);
    await fsp.utimes(lockPath, past, past);
    const original = patchable.rm;
    patchable.rm = (p, options) => (p === lockPath ? Promise.reject(Object.assign(new Error('EPERM'), { code: 'EPERM' })) : original(p, options));
    try {
      assert.strictEqual(await withFileLock(target, async () => 'ok', { lockDir, timeoutMs: 80, onTimeout: 'throw' }), 'ok');
    } finally {
      patchable.rm = original;
    }
    assert.strictEqual(fs.existsSync(lockPath), true);
  });

  it('查不到鎖檔狀態時，到了時限就結束，不會一直重試', async () => {
    const target = path.join(dir, 'store.json');
    const lockPath = await lockFilePathFor(target, lockDir);
    await fsp.writeFile(lockPath, '111111:unknown', 'utf8');
    const original = patchable.stat;
    patchable.stat = ((p: string, ...rest: unknown[]) =>
      p === lockPath
        ? Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' }))
        : (original as (...args: unknown[]) => unknown)(p, ...rest)) as typeof fsp.stat;
    try {
      const work = withFileLock(target, async () => 'ok', { lockDir, timeoutMs: 80, retryMinMs: 5, retryMaxMs: 10, onTimeout: 'throw' });
      await assert.rejects(work, (err: unknown) => err instanceof FileLockTimeoutError);
    } finally {
      patchable.stat = original;
    }
  });

  it('判斷鎖已過期之後，別人先接手並建立新鎖時，不會刪掉別人的新鎖', async () => {
    const target = path.join(dir, 'store.json');
    const lockPath = await lockFilePathFor(target, lockDir);
    await fsp.writeFile(lockPath, '111111:dead-process', 'utf8');
    const past = new Date(Date.now() - 20000);
    await fsp.utimes(lockPath, past, past);
    const original = patchable.open;
    let replaced = false;
    patchable.open = (async (p: string, ...rest: unknown[]) => {
      if (!replaced && p !== lockPath && String(p).startsWith(lockPath)) {
        replaced = true;
        fs.rmSync(lockPath);
        fs.writeFileSync(lockPath, '222222:new-owner', 'utf8');
      }
      return (original as (...args: unknown[]) => unknown)(p, ...rest);
    }) as typeof fsp.open;
    try {
      const work = withFileLock(target, async () => 'ok', { lockDir, timeoutMs: 80, retryMinMs: 5, retryMaxMs: 10, onTimeout: 'throw' });
      await assert.rejects(work, (err: unknown) => err instanceof FileLockTimeoutError);
    } finally {
      patchable.open = original;
    }
    assert.strictEqual(replaced, true);
    assert.strictEqual(fs.readFileSync(lockPath, 'utf8'), '222222:new-owner');
    assert.deepStrictEqual(fs.readdirSync(lockDir), [path.basename(lockPath)]);
  });

  it('接手到一半就中斷的程序，不會讓後面的程序永遠接手不了', async () => {
    const target = path.join(dir, 'store.json');
    const lockPath = await lockFilePathFor(target, lockDir);
    await fsp.writeFile(lockPath, '111111:dead-process', 'utf8');
    const past = new Date(Date.now() - 20000);
    await fsp.utimes(lockPath, past, past);
    const originalRm = patchable.rm;
    patchable.rm = () => new Promise<void>(() => undefined);
    void withFileLock(target, async () => 'never', { lockDir, timeoutMs: 200 });
    for (let i = 0; i < 100 && fs.readdirSync(lockDir).length < 2; i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    await new Promise((r) => setTimeout(r, 30));
    patchable.rm = originalRm;
    const claim = fs.readdirSync(lockDir).find((name) => name !== path.basename(lockPath));
    assert.ok(claim, '應該留下接手中的記號');
    fs.utimesSync(path.join(lockDir, claim!), past, past);
    assert.strictEqual(await withFileLock(target, async () => 'ok', { lockDir, timeoutMs: 2000, onTimeout: 'throw' }), 'ok');
    assert.deepStrictEqual(fs.readdirSync(lockDir), []);
  });

  it('存檔時間超過過期時限時，持有者會持續續租，別人不會中途插進來', async () => {
    const target = path.join(dir, 'store.json');
    const options = { lockDir, staleMs: 300, timeoutMs: 5000, retryMinMs: 5, retryMaxMs: 15 };
    let active = 0;
    let maxActive = 0;
    const work = (ms: number) => async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, ms));
      active--;
    };
    const first = withFileLock(target, work(900), options);
    await new Promise((r) => setTimeout(r, 50));
    await Promise.all([first, withFileLock(target, work(10), options)]);
    assert.strictEqual(maxActive, 1);
  });

  it('等不到鎖時依選項決定丟出逾時錯誤或直接執行，且 CLI 會回報請稍後再試', async () => {
    const target = path.join(dir, '.vscode', 'function-bookmarks.json');
    const lockPath = await lockFilePathFor(target, lockDir);
    await fsp.writeFile(lockPath, '222222:busy-holder', 'utf8');

    await assert.rejects(
      () =>
        withFileLock(target, async () => 'nope', {
          lockDir,
          timeoutMs: 120,
          staleMs: 10000,
          onTimeout: 'throw',
          retryMinMs: 10,
          retryMaxMs: 20,
        }),
      (err: unknown) => err instanceof FileLockTimeoutError,
    );

    const proceeded = await withFileLock(target, async () => 'fallback-ok', {
      lockDir,
      timeoutMs: 120,
      staleMs: 10000,
      onTimeout: 'proceed',
      retryMinMs: 10,
      retryMaxMs: 20,
    });
    assert.strictEqual(proceeded, 'fallback-ok');
    assert.strictEqual(await fsp.readFile(lockPath, 'utf8'), '222222:busy-holder', '逾時直接執行時不可刪掉他人的鎖');

    fs.mkdirSync(path.join(dir, '.vscode'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'a.py'), 'x = 1\n', 'utf8');
    let err = '';
    const code = await run(['add', 'a.py:1', '--line'], {
      cwd: dir,
      root: dir,
      out: () => undefined,
      err: (t) => (err += t),
      lockOptions: { lockDir, timeoutMs: 120, staleMs: 10000, retryMinMs: 10, retryMaxMs: 20 },
    });
    assert.notStrictEqual(code, 0);
    assert.ok(err.toLowerCase().includes('try again'), err);
  });

  it('鎖檔目錄無法建立鎖時，直接執行原函式不中斷', async () => {
    const target = path.join(dir, 'store.json');
    const notADir = path.join(lockDir, 'regular-file');
    await fsp.writeFile(notADir, 'x', 'utf8');

    const result = await withFileLock(target, async () => 'direct-run', {
      lockDir: notADir,
      timeoutMs: 200,
      onTimeout: 'throw',
    });
    assert.strictEqual(result, 'direct-run');
  });
});
