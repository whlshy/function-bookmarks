import * as assert from 'assert';
import * as fc from 'fast-check';
import { shortenLongGaps } from '../../../src/detection/longGaps';
import { check } from './check';

describe('縮短超長空白（shortenLongGaps）', () => {
  const piece = fc.oneof(
    fc.tuple(fc.constantFrom(' ', '\t'), fc.integer({ min: 0, max: 450 })).map(([ch, n]) => ch.repeat(n)),
    fc.constantFrom('a', 'b c', '\n', '\r\n', '計算'),
  );

  it('超過 200 個的空白縮成 200 個，其他內容不變，位置可以換算回去', () => {
    check(fc.array(piece, { maxLength: 12 }), (pieces) => {
      const original = pieces.join('');
      const { text, toOriginal, fromOriginal } = shortenLongGaps(original);
      assert.strictEqual(text, original.replace(/([ \t]{200})[ \t]+/g, '$1'));
      for (let at = 0; at < text.length; at++) {
        assert.strictEqual(original[toOriginal(at)], text[at]);
        assert.strictEqual(fromOriginal(toOriginal(at)), at);
      }
      assert.strictEqual(toOriginal(text.length), original.length);
      assert.strictEqual(fromOriginal(original.length), text.length);
    });
  });
});
