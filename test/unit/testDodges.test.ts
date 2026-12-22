import * as assert from 'assert';
import { parseText } from './projectSource';
import { dodgedTestsIn, dodgesInSettings } from './testDodges';

const found = (text: string) => dodgedTestsIn(parseText('test/unit/sample.test.ts', text)).map((d) => d.what);
const inTest = (body: string) => `it('a', function () { ${body} });`;

describe('躲掉測試的寫法', () => {
  const caught = [
    `it.skip('a', () => {});`,
    `describe.only('a', () => {});`,
    `xit('a', () => {});`,
    `(isWin ? it.skip : it)('a', () => {});`,
    `(cond && describe.skip || describe)('a', () => {});`,
    `it['skip']('a', () => {});`,
    `it?.skip('a', () => {});`,
    `(it.skip)('a', () => {});`,
    `it/* eslint-disable */.skip('a', () => {});`,
    'it.skip`a`;',
    `globalThis.it.skip('a', () => {});`,
    `const { skip } = it; skip('a', () => {});`,
    `const s = it.skip; s('a', () => {});`,
    `it.skip.call(null, 'a', () => {});`,
    `[it.skip][0]('a', () => {});`,
    inTest('this.skip();'),
    inTest(`this['skip']();`),
    inTest('this?.skip();'),
    inTest('(this.skip)();'),
    inTest('this.skip.call(this);'),
    inTest('const self = this; self.skip();'),
    inTest('const { skip } = this; skip();'),
    inTest('run(() => this.skip());'),
    `it.only('a', function () { this.skip(); });`,
    `function prepare(this: Mocha.Context) { this.skip(); }`,
    `it('a', () => { throw new Mocha.Pending('x'); });`,
    `describe('a', function () { this.retries(3); });`,
    `describe('a', function () { const ctx = this; ctx.retries(3); });`,
    `it('a', () => {}).retries(2);`,
    `it('a', () => {})?.retries(2);`,
    `it('a', () => {}).timeout(9).retries(2);`,
    `const t = it('a', () => {}); t.retries(2);`,
    inTest('this.test.retries(2);'),
    inTest('this.test?.retries(2);'),
    `beforeEach(function () { this.currentTest?.retries(2); });`,
    inTest('this.runnable().retries(2);'),
    inTest('this.runnable()?.retries(2);'),
    `new Mocha({ retries: 3 });`,
    `new Mocha({ grep: 'a' });`,
    `const mocha = new Mocha(); mocha.retries(3);`,
    `const mocha = new Mocha(); mocha.invert();`,
    `it('之後再補');`,
    'it(`之後 ${n}`);',
    `const title = 'x'; it(title);`,
    `it('a', undefined);`,
    `it('a', void 0);`,
    `it(...args);`,
  ];
  const allowed = [
    `it('a', () => {});`,
    `it('a', run);`,
    `readText(p, { retries: 1 });`,
    `getClient().retries(3);`,
    `makeRequest().timeout(10).retries(2);`,
    `(fetcher).retries(2);`,
    `list.skip(3);`,
    `class Lexer { skip() {} next() { this.skip(); } }`,
    `class Policy { retries(n: number) {} apply() { this.retries(2); } }`,
    `const reader = { skip() {}, run() { this.skip(); } };`,
    inTest('const reader = { skip() {}, run() { this.skip(); } };'),
    `const it = (s: string) => s.length; it('hello');`,
    `function context(s: string) { return s; } context('hello');`,
    `const context = { skip(n: number) { return n; } }; context.skip(1);`,
    `rule.test('a');`,
    `new Mocha({ forbidOnly: true });`,
    `const options = { xit: 1 }; options.xit;`,
  ];

  it('略過、只跑一個、失敗重跑、只有名稱：各種寫法都抓得到', () => {
    assert.deepStrictEqual(caught.filter((text) => !found(text).length), []);
  });

  it('名稱相近的一般程式不會誤擋', () => {
    assert.deepStrictEqual(allowed.filter((text) => found(text).length), []);
  });

  it('設定檔、指令參數與 CI 也不能略過或重跑', () => {
    const good = { files: ['package.json'], manifest: '{"scripts":{"test:unit":"mocha --forbid-only \\"out/test/unit/**/*.test.js\\""}}', workflows: ['run: npm test\nif: runner.os == \'Linux\''] };
    assert.deepStrictEqual(dodgesInSettings(good), []);
    const withCommand = (extra: string) => ({ ...good, manifest: good.manifest.replace('--forbid-only', `--forbid-only ${extra}`) });
    const bad = [
      { ...good, files: ['.mocharc.json'] },
      { ...good, manifest: good.manifest.replace('{', '{"mocha":{"retries":2},') },
      { ...good, manifest: good.manifest.replace('--forbid-only ', '') },
      { ...good, manifest: good.manifest.replace('**/*.test.js', 'cli.test.js') },
      ...['--retries 3', '--retries=3', '-g a', '--grep a', '--invert', '--ignore x', '--config x'].map(withCommand),
      ...['continue-on-error: true', 'MOCHA_GREP: a', 'run: npm test || true', 'if: false', 'if: ${{ false }}', 'uses: nick-fields/retry@v3'].map((text) => ({ ...good, workflows: [text] })),
    ];
    assert.deepStrictEqual(bad.filter((s) => !dodgesInSettings(s).length), []);
  });
});
