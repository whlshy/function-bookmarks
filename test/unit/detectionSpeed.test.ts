import * as assert from 'assert';
import { detect } from './helpers';
import { SAMPLES } from './random/samples';

const FIRST_SIZE = 60_000;
const LARGEST_SIZE = 2_000_000;
const LONG_ENOUGH_MS = 6;
const GROWTH = 4;
const MAX_RATIO = 9;
const ATTEMPTS = 4;

function repeatTo(text: string, size: number): string {
  return `${text}\n`.repeat(Math.ceil(size / (text.length + 1)));
}

function timeOf(text: string, languageId: string): number {
  const start = performance.now();
  detect(text, languageId);
  return performance.now() - start;
}

function measure(text: string, languageId: string): { small: number; large: number; ratio: number } {
  let size = FIRST_SIZE;
  let small = 0;
  for (;;) {
    const input = repeatTo(text, size);
    small = Math.min(timeOf(input, languageId), timeOf(input, languageId));
    if (small >= LONG_ENOUGH_MS || size >= LARGEST_SIZE) {
      break;
    }
    size *= 2;
  }
  const large = timeOf(repeatTo(text, size * GROWTH), languageId);
  return { small, large, ratio: large / Math.max(small, 1) };
}

describe('大檔案的偵測速度', function () {
  this.timeout(120_000);

  it(`內容變 ${GROWTH} 倍，時間不可超過 ${MAX_RATIO} 倍（成平方成長會是 ${GROWTH ** 2} 倍）`, () => {
    const slow: string[] = [];
    for (const s of SAMPLES) {
      let result = measure(s.text, s.languageId);
      for (let i = 1; i < ATTEMPTS && result.ratio > MAX_RATIO; i++) {
        result = measure(s.text, s.languageId);
      }
      if (result.ratio > MAX_RATIO) {
        slow.push(`${s.languageId}（${s.name}）：${result.small.toFixed(0)} → ${result.large.toFixed(0)} 毫秒`);
      }
    }
    assert.deepStrictEqual(slow, [], '大檔案會讓編輯器卡住。請檢查是否每找到一個函式就重新掃描整份檔案，改成只掃一次再查表。');
  });
});
