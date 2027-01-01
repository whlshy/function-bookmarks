import * as assert from 'assert';
import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { atomicWriteFile, isAtomicTempPath, renameWithRetry } from '../../src/core/atomicWrite';
import { BOOKMARKS_FILE } from '../../src/core/storeFile';

describe('原子寫入（atomicWriteFile）', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-atomic-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('自動建立父目錄、覆蓋寫入且同目錄不殘留 .tmp 暫存檔', async () => {
    const target = path.join(dir, '.vscode', 'function-bookmarks.json');
    const v1 = JSON.stringify({ version: 1, symbols: [], bookmarks: [{ id: 'a', file: 'a.py', line: 1 }] }, null, 2) + '\n';
    const v2 = JSON.stringify({ version: 1, symbols: [], bookmarks: [{ id: 'b', file: 'b.py', line: 2 }] }, null, 2) + '\n';

    assert.strictEqual(await atomicWriteFile(target, v1), 'renamed');
    assert.strictEqual(await fsp.readFile(target, 'utf8'), v1);

    assert.strictEqual(await atomicWriteFile(target, v2), 'renamed');
    assert.strictEqual(await fsp.readFile(target, 'utf8'), v2);

    const files = await fsp.readdir(path.dirname(target));
    assert.deepStrictEqual(files, ['function-bookmarks.json'], '不應殘留任何 .tmp 暫存檔');
  });

  it('改名持續失敗時清掉暫存檔、退回直接覆寫並回傳 overwritten', async () => {
    const target = path.join(dir, '.vscode', 'function-bookmarks.json');
    const v1 = JSON.stringify({ version: 1, symbols: [], bookmarks: [{ id: 'old', file: 'a.py', line: 1 }] }, null, 2) + '\n';
    const v2 = JSON.stringify({ version: 1, symbols: [], bookmarks: [{ id: 'new', file: 'b.py', line: 2 }] }, null, 2) + '\n';
    await atomicWriteFile(target, v1);

    let attempts = 0;
    const mode = await atomicWriteFile(target, v2, {
      baseDelayMs: 1,
      rename: async () => {
        attempts++;
        throw Object.assign(new Error('simulated EPERM'), { code: 'EPERM' });
      },
    });

    assert.strictEqual(mode, 'overwritten', '改名持續失敗時應走退路並回傳 overwritten');
    assert.strictEqual(attempts, 10, '預設應重試滿 10 次才走退路');
    assert.strictEqual(await fsp.readFile(target, 'utf8'), v2, '走退路覆寫後內容應正確');
    const files = await fsp.readdir(path.dirname(target));
    assert.deepStrictEqual(files, ['function-bookmarks.json'], '走退路後不可殘留 .tmp 暫存檔');
  });

  it('改名時連線中斷，暫存檔也讀不到時，不直接覆寫原本的檔案', async () => {
    const target = path.join(dir, '.vscode', 'function-bookmarks.json');
    await atomicWriteFile(target, '{"v":1}\n');
    const rename = async (from: string) => {
      await fsp.rm(from);
      throw Object.assign(new Error('network name deleted'), { code: 'ECONNRESET' });
    };
    await assert.rejects(() => atomicWriteFile(target, '{"v":2}\n', { rename }), /network name deleted/);
    assert.strictEqual(await fsp.readFile(target, 'utf8'), '{"v":1}\n');
  });

  it('改名時連線中斷就保留原檔並清掉暫存檔，不退回直接覆寫', async () => {
    const target = path.join(dir, '.vscode', 'function-bookmarks.json');
    await atomicWriteFile(target, '{"v":1}\n');
    for (const code of ['ETIMEDOUT', 'ECONNRESET', 'ECONNABORTED', 'ENETRESET', 'EIO', 'EHOSTUNREACH', 'ESTALE', 'ENODEV', 'ENOSPC']) {
      const rename = async () => {
        throw Object.assign(new Error(code), { code });
      };
      await assert.rejects(() => atomicWriteFile(target, '{"v":2}\n', { rename }), new RegExp(code));
      assert.strictEqual(await fsp.readFile(target, 'utf8'), '{"v":1}\n', code);
      assert.deepStrictEqual(await fsp.readdir(path.dirname(target)), ['function-bookmarks.json'], code);
    }
  });

  it('改名遇到等再久也不會好的錯誤時，不浪費時間重試', async () => {
    let attempts = 0;
    const rename = async () => {
      attempts++;
      throw Object.assign(new Error('is a directory'), { code: 'EISDIR' });
    };
    await assert.rejects(() => renameWithRetry('a', 'b', 10, 40, rename), /is a directory/);
    assert.strictEqual(attempts, 1);
  });

  it('同時大量讀寫時，全部以 rename 完成則讀者絕不讀到空字串或半截 JSON，且最後內容正確不殘留 .tmp', async () => {
    const target = path.join(dir, '.vscode', 'function-bookmarks.json');
    const makePayload = (tag: string, count: number) =>
      JSON.stringify(
        {
          version: 1,
          symbols: [],
          bookmarks: Array.from({ length: count }, (_, i) => ({
            id: `${tag}-${i}`,
            file: `app/mod_${i}.py`,
            line: i,
            label: `${tag} 書籤 ${i}`,
          })),
        },
        null,
        2,
      ) + '\n';
    const vA = makePayload('alpha', 80);
    const vB = makePayload('beta', 80);
    await atomicWriteFile(target, vA);

    let writing = true;
    let reads = 0;
    const brokenReads: string[] = [];

    const reader = async () => {
      while (writing) {
        try {
          const text = await fsp.readFile(target, 'utf8');
          reads++;
          if (text !== vA && text !== vB) {
            brokenReads.push(`length=${text.length} head=${JSON.stringify(text.slice(0, 40))}`);
          } else {
            JSON.parse(text);
          }
        } catch (err) {
          const code = (err as { code?: unknown } | null | undefined)?.code;
          if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') {
            throw err;
          }
        }
        await new Promise((r) => setTimeout(r, 1));
      }
    };

    let renamedCount = 0;
    let overwrittenCount = 0;
    let lastPayload = vA;
    const readers = [reader(), reader()];
    try {
      for (let i = 0; i < 30; i++) {
        const payload = i % 2 === 0 ? vB : vA;
        const mode = await atomicWriteFile(target, payload);
        lastPayload = payload;
        if (mode === 'renamed') {
          renamedCount++;
        } else {
          overwrittenCount++;
        }
      }
    } finally {
      writing = false;
    }
    await Promise.all(readers);

    const summary = `renamed=${renamedCount}, overwritten=${overwrittenCount}, reads=${reads}, brokenReads=${brokenReads.length}`;
    assert.strictEqual(renamedCount + overwrittenCount, 30, `應完成 30 次寫入（${summary}）`);
    assert.ok(reads >= 10, `測試期間應完成多次讀取（${summary}）`);
    if (overwrittenCount === 0) {
      assert.deepStrictEqual(
        brokenReads,
        [],
        `全部以 rename 完成時不應讀到空字串或半截 JSON（${summary}）：${brokenReads.slice(0, 3).join('; ')}`,
      );
    } else {
      console.log(`      [atomicWrite 併發] 發生退路覆寫：${summary}`);
    }
    assert.strictEqual(
      await fsp.readFile(target, 'utf8'),
      lastPayload,
      `最後內容應等於最後一次寫入（${summary}）`,
    );
    const remaining = await fsp.readdir(path.dirname(target));
    assert.deepStrictEqual(remaining, ['function-bookmarks.json'], `大量寫入後不可殘留 .tmp 暫存檔（${summary}）`);
  }).timeout(30000);

  it('isAtomicTempPath 正確辨識書籤暫存檔，不誤判正式書籤檔或其他檔案', () => {
    assert.strictEqual(isAtomicTempPath('.vscode/function-bookmarks.json.1234.1.tmp', BOOKMARKS_FILE), true);
    assert.strictEqual(isAtomicTempPath('/workspace/proj/.vscode/function-bookmarks.json.99.2.tmp', BOOKMARKS_FILE), true);
    assert.strictEqual(isAtomicTempPath('.vscode/function-bookmarks.json', BOOKMARKS_FILE), false);
    assert.strictEqual(isAtomicTempPath('.vscode/function-bookmarks.json.tmp', BOOKMARKS_FILE), false);
    assert.strictEqual(isAtomicTempPath('.vscode/other.tmp', BOOKMARKS_FILE), false);
    assert.strictEqual(isAtomicTempPath('.vscode/function-bookmarks.json.1/sub.tmp', BOOKMARKS_FILE), false);
  });

  it('目標是符號連結時寫入真實檔案並保留符號連結本身', async function () {
    const realDir = path.join(dir, 'real');
    const realTarget = path.join(realDir, 'bookmarks.json');
    const linkDir = path.join(dir, '.vscode');
    const linkPath = path.join(linkDir, 'function-bookmarks.json');
    await fsp.mkdir(realDir, { recursive: true });
    await fsp.mkdir(linkDir, { recursive: true });
    await fsp.writeFile(realTarget, '{"version":1,"symbols":[]}\n', 'utf8');
    try {
      await fsp.symlink(realTarget, linkPath, 'file');
    } catch (err) {
      const code = (err as { code?: unknown } | null | undefined)?.code;
      if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES')) {
        this.skip();
        return;
      }
      throw err;
    }

    const updated = '{"version":1,"symbols":[],"bookmarks":[{"id":"sym","file":"a.py","line":1}]}\n';
    await atomicWriteFile(linkPath, updated);

    const st = await fsp.lstat(linkPath);
    assert.strictEqual(st.isSymbolicLink(), true, '符號連結本身不可被覆蓋成一般檔案');
    assert.strictEqual(await fsp.readFile(realTarget, 'utf8'), updated, '真實目標檔應更新為新內容');
    assert.strictEqual(await fsp.readFile(linkPath, 'utf8'), updated, '透過符號連結應讀到新內容');
    const linkDirFiles = await fsp.readdir(linkDir);
    assert.deepStrictEqual(linkDirFiles, ['function-bookmarks.json']);
    const realDirFiles = await fsp.readdir(realDir);
    assert.deepStrictEqual(realDirFiles, ['bookmarks.json']);
  });
});
