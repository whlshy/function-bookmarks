import * as assert from 'assert';
import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { lockFilePathFor, withFileLock } from '../../../src/core/fileLock';
import { TIMEOUT_MS } from './check';

const patchable = require('fs/promises') as Record<string, (...args: unknown[]) => Promise<unknown>>;
const DELAYED = ['open', 'stat', 'readFile', 'rm', 'rename'];
const ROUNDS = 3;
const FILES_PER_ROUND = 25;
const WRITERS = 5;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('隨機測試：檔案鎖', function () {
  this.timeout(TIMEOUT_MS);
  const originals = new Map(DELAYED.map((name) => [name, patchable[name]]));

  beforeEach(() => {
    for (const [name, original] of originals) {
      patchable[name] = async (...args) => {
        await pause(Math.random() < 0.6 ? Math.random() * 12 : 0);
        const result = await original(...args);
        await pause(Math.random() < 0.4 ? Math.random() * 12 : 0);
        return result;
      };
    }
  });

  afterEach(() => {
    originals.forEach((original, name) => (patchable[name] = original));
  });

  it('磁碟忽快忽慢、又有當掉的程式留下的鎖：同一時間仍只有一個能寫，結束後不留下檔案', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-lock-random-'));
    const compete = async (index: number) => {
      const lockDir = fs.mkdtempSync(path.join(root, `${index}-`));
      const target = path.join(lockDir, 'store.json');
      const lockPath = await lockFilePathFor(target, lockDir);
      const past = new Date(Date.now() - 60_000);
      fs.writeFileSync(lockPath, 'crashed');
      fs.utimesSync(lockPath, past, past);
      let active = 0;
      let most = 0;
      const write = async () => {
        most = Math.max(most, ++active);
        await pause(10);
        active--;
      };
      await Promise.all(Array.from({ length: WRITERS }, () => withFileLock(target, write, { lockDir, timeoutMs: 20_000, retryMinMs: 1, retryMaxMs: 6 })));
      return { most, left: fs.readdirSync(lockDir) };
    };
    try {
      for (let round = 0; round < ROUNDS; round++) {
        for (const result of await Promise.all(Array.from({ length: FILES_PER_ROUND }, (_, i) => compete(round * FILES_PER_ROUND + i)))) {
          assert.deepStrictEqual(result, { most: 1, left: [] });
        }
      }
    } finally {
      await fsp.rm(root, { recursive: true, force: true });
    }
  });
});
