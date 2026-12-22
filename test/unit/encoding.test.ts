import * as assert from 'assert';
import {
  decodeBytes,
  encodingFromSettings,
  isDefaultUtf8Encoding,
  isGarbled,
  isPureAscii,
  normalizeLineEndings,
  toTextDecoderLabel,
} from '../../src/core/encoding';

describe('檔案位元組解碼與編碼對應（encoding）', () => {
  it('自動去掉 UTF-8、UTF-16 LE、UTF-16 BE 的 BOM 並正確解碼', () => {
    const utf8Bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('def f():\n    return "測試"\n', 'utf8')]);
    assert.strictEqual(decodeBytes(utf8Bom), 'def f():\n    return "測試"\n');

    const text = 'line1\n中文\n';
    const leBom = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    assert.strictEqual(decodeBytes(leBom), text);

    const beBody = Buffer.from(text, 'utf16le');
    for (let i = 0; i < beBody.length; i += 2) {
      const tmp = beBody[i];
      beBody[i] = beBody[i + 1];
      beBody[i + 1] = tmp;
    }
    const beBom = Buffer.concat([Buffer.from([0xfe, 0xff]), beBody]);
    assert.strictEqual(decodeBytes(beBom), text);
  });

  it('分得出解錯編碼的亂碼，和檔案裡本來就有的 U+FFFD 字元', () => {
    const big5 = Buffer.from([0xa4, 0xa4, 0xa4, 0xe5]);
    assert.strictEqual(isGarbled(big5, decodeBytes(big5)!), true);
    assert.strictEqual(isGarbled(big5, decodeBytes(big5, 'big5')!), false);

    const literal = 'mark = "\uFFFD"\n';
    const utf8 = Buffer.from(literal, 'utf8');
    assert.strictEqual(isGarbled(utf8, decodeBytes(utf8)!), false);
    const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8]);
    assert.strictEqual(isGarbled(withBom, decodeBytes(withBom)!), false);
    const utf16 = Buffer.from(literal, 'utf16le');
    assert.strictEqual(isGarbled(utf16, decodeBytes(utf16, 'utf16le')!), false);
    assert.strictEqual(isGarbled(utf8, decodeBytes(utf8, 'shiftjis')!), decodeBytes(utf8, 'shiftjis')!.includes('\uFFFD'));
  });

  it('支援 Big5、GBK、Shift_JIS 與純 ASCII 快速路徑，不支援的編碼回傳 undefined', () => {
    const big5 = Buffer.from([0xa4, 0xa4, 0xa4, 0xe5]);
    assert.strictEqual(decodeBytes(big5, 'big5'), '中文');
    assert.strictEqual(decodeBytes(big5, 'big5hkscs'), '中文');

    const gbk = Buffer.from([0xd6, 0xd0, 0xce, 0xc4]);
    assert.strictEqual(decodeBytes(gbk, 'gbk'), '中文');
    assert.strictEqual(decodeBytes(gbk, 'gb2312'), '中文');

    const sjis = Buffer.from([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea]);
    assert.strictEqual(decodeBytes(sjis, 'shiftjis'), '日本語');
    assert.strictEqual(decodeBytes(sjis, 'Shift_JIS'), '日本語');

    const ascii = Buffer.from('const x = 1;\n', 'ascii');
    assert.strictEqual(isPureAscii(ascii), true);
    assert.strictEqual(decodeBytes(ascii, 'big5'), 'const x = 1;\n');
    assert.strictEqual(isPureAscii(Buffer.from('a\0b\0', 'latin1')), false);

    assert.strictEqual(decodeBytes(big5, 'ebcdic-unsupported'), undefined);
    assert.strictEqual(toTextDecoderLabel('unknown-enc'), undefined);
    assert.strictEqual(isDefaultUtf8Encoding(undefined), true);
    assert.strictEqual(isDefaultUtf8Encoding('utf8'), true);
    assert.strictEqual(isDefaultUtf8Encoding('utf8bom'), true);
    assert.strictEqual(isDefaultUtf8Encoding('big5'), false);
  });

  it('統一 CRLF、CR 與 LF 換行，並依語言優先讀取 settings.json 的 files.encoding', () => {
    assert.strictEqual(normalizeLineEndings('a\r\nb\rc\nd'), 'a\nb\nc\nd');
    const settings = {
      'files.encoding': 'big5',
      '[python]': {
        'files.encoding': 'shiftjis',
      },
    };
    assert.strictEqual(encodingFromSettings(settings, 'python'), 'shiftjis');
    assert.strictEqual(encodingFromSettings(settings, 'javascript'), 'big5');
    assert.strictEqual(encodingFromSettings(settings), 'big5');
  });
});
