import * as assert from 'assert';
import { FolderAwayError, readUnlessAway } from '../../src/core/folderAway';

const failing = (code: string) => Object.assign(new Error(code), { code });

async function outcome(reads: (string | Error)[], presence: boolean[]): Promise<{ result: unknown; left: [number, number] }> {
  const next = async () => {
    const read = reads.shift()!;
    if (read instanceof Error) {
      throw read;
    }
    return read;
  };
  const result = await readUnlessAway(next, async () => presence.shift()!, '連不上').catch((err: unknown) => (err instanceof FolderAwayError ? '連不上' : (err as { code: string }).code));
  return { result, left: [reads.length, presence.length] };
}

describe('分辨「檔案不存在」與「專案資料夾連不上」', () => {
  it('讀得到就直接回傳，不多查資料夾', async () => {
    assert.deepStrictEqual(await outcome(['a'], [true]), { result: 'a', left: [0, 1] });
  });

  it('資料夾還在、重讀仍找不到，才算檔案不存在', async () => {
    assert.deepStrictEqual(await outcome([failing('ENOENT'), failing('ENOENT')], [true, true]), { result: 'ENOENT', left: [0, 0] });
    assert.deepStrictEqual(await outcome([failing('ENOENT'), 'a'], [true]), { result: 'a', left: [0, 0] });
  });

  it('資料夾不在，或重讀之後才不見，都算連不上', async () => {
    assert.deepStrictEqual(await outcome([failing('ENOENT')], [false]), { result: '連不上', left: [0, 0] });
    assert.deepStrictEqual(await outcome([failing('ENOENT'), failing('ENOENT')], [true, false]), { result: '連不上', left: [0, 0] });
    for (const code of ['UNKNOWN', 'ECONNRESET', 'EIO', 'ETIMEDOUT']) {
      assert.deepStrictEqual(await outcome([failing(code)], [false]), { result: '連不上', left: [0, 0] }, code);
    }
  });

  it('檔案被鎖住或沒有權限時照原本的錯誤處理', async () => {
    assert.deepStrictEqual(await outcome([failing('EBUSY'), 'a'], [true]), { result: 'EBUSY', left: [1, 0] });
  });
});
