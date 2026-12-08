import * as assert from 'assert';
import { isNotFound } from '../../src/util/fsErrors';

describe('檔案系統錯誤分類（isNotFound）', () => {
  it('Node ENOENT 與 VS Code FileNotFound 皆視為找不到檔案，不依賴 instanceof', () => {
    const enoent = Object.assign(new Error('no such file'), { code: 'ENOENT' });
    const vsNotFound = Object.assign(new Error('file not found'), { code: 'FileNotFound' });
    assert.strictEqual(isNotFound(enoent), true);
    assert.strictEqual(isNotFound(vsNotFound), true);
    assert.strictEqual(isNotFound({ code: 'ENOENT' }), true);
    assert.strictEqual(isNotFound({ code: 'FileNotFound' }), true);
  });

  it('權限不足、檔案被鎖或其他錯誤不可誤判為找不到檔案', () => {
    for (const code of ['EACCES', 'EPERM', 'EBUSY', 'EISDIR', 'NoPermissions', 'Unavailable', 'Unknown']) {
      assert.strictEqual(isNotFound(Object.assign(new Error(code), { code })), false, `錯誤碼 ${code} 不應視為找不到檔案`);
    }
    assert.strictEqual(isNotFound(new Error('generic')), false);
    assert.strictEqual(isNotFound(null), false);
    assert.strictEqual(isNotFound(undefined), false);
    assert.strictEqual(isNotFound('ENOENT'), false);
  });
});
