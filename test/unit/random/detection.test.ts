import * as assert from 'assert';
import * as fc from 'fast-check';
import { DetectedSymbol } from '../../../src/detection/types';
import { detect } from '../helpers';
import { check, TIMEOUT_MS } from './check';
import { LANGUAGES_WITHOUT_SAMPLE, Sample, SAMPLES } from './samples';

type Shape = [string, string, number, number, number, Shape[]];

function shape(symbols: DetectedSymbol[], shift = 0): Shape[] {
  return symbols.map((s) => [s.kind, s.path, s.startLine - shift, s.nameLine - shift, s.endLine - shift, shape(s.children, shift)]);
}

function assertWellFormed(symbols: DetectedSymbol[], lineCount: number, parent?: DetectedSymbol): void {
  let previous = -1;
  for (const s of symbols) {
    const where = `${s.kind} ${s.path}（第 ${s.startLine}–${s.endLine} 行）`;
    assert.ok(s.name.length > 0, `${where} 沒有名稱`);
    assert.ok(s.startLine <= s.nameLine && s.nameLine <= s.endLine, `${where} 名稱在第 ${s.nameLine} 行，不在範圍內`);
    assert.ok(s.startLine >= 0 && s.endLine < lineCount, `${where} 超出檔案的 ${lineCount} 行`);
    assert.ok(s.startOffset >= previous, `${where} 沒有依位置排序`);
    if (parent) {
      assert.ok(s.startOffset >= parent.startOffset && s.endOffset <= parent.endOffset, `${where} 超出上層 ${parent.path}`);
    }
    previous = s.startOffset;
    assertWellFormed(s.children, lineCount, s);
  }
}

const sampleArb = fc.constantFrom(...SAMPLES);

const damagedArb: fc.Arbitrary<Sample> = fc
  .tuple(sampleArb, fc.nat(200), fc.nat(200), fc.constantFrom('', '{', '}', '(', '"', "'", '`', '/*', '#', '<', '"""', 'end', '\\'))
  .map(([s, from, count, extra]) => {
    const lines = s.text.split('\n');
    const at = from % lines.length;
    lines.splice(at, count % 6, extra);
    return { ...s, text: lines.join('\n') };
  });

describe('隨機測試：函式偵測', function () {
  this.timeout(TIMEOUT_MS);

  it('每種語言都有樣本', () => {
    assert.deepStrictEqual(LANGUAGES_WITHOUT_SAMPLE, []);
    assert.deepStrictEqual(SAMPLES.filter((s) => s.name.endsWith('_SAMPLE') && !detect(s.text, s.languageId).symbols.length).map((s) => s.name), []);
  });

  it('每份樣本換成 Windows 換行，結果相同', () => {
    for (const s of SAMPLES) {
      assert.deepStrictEqual(shape(detect(s.text.replace(/\n/g, '\r\n'), s.languageId).symbols), shape(detect(s.text, s.languageId).symbols), `${s.name}（${s.languageId}）`);
    }
  });

  it('檔案中間被刪改、出現不成對的符號：不出錯，範圍仍然合理', () => {
    check(damagedArb, (s) => assertWellFormed(detect(s.text, s.languageId).symbols, s.text.split('\n').length), 1500);
  });

  it('檔案中間被刪改後，換行格式不影響結果', () => {
    check(
      damagedArb,
      (s) => assert.deepStrictEqual(shape(detect(s.text.replace(/\n/g, '\r\n'), s.languageId).symbols), shape(detect(s.text, s.languageId).symbols), s.languageId),
      1500,
    );
  });

  it('最上面多加空白行：所有函式一起往下移，其他都不變', () => {
    check(fc.tuple(damagedArb, fc.integer({ min: 1, max: 5 })), ([s, blank]) => {
      assert.deepStrictEqual(shape(detect('\n'.repeat(blank) + s.text, s.languageId).symbols, blank), shape(detect(s.text, s.languageId).symbols), s.languageId);
    }, 1000);
  });
});
