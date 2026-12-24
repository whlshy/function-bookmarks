import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';

const ROOT = path.resolve(__dirname, '../../..');
const moduleUrl = (name: string) => JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts/detection', name)).href);

function run(...args: string[]) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'detection.mjs'), ...args], { cwd: ROOT, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

function runModule(script: string): unknown {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: ROOT, encoding: 'utf8' });
  return JSON.parse(r.stdout || JSON.stringify(r.stderr));
}

const GRAMMAR = `{
  id: 'demo',
  extension: '.demo',
  start: 'file',
  names: ['f'],
  rules: {
    file: ['«item»', '«item»\\n«file»'],
    item: [{ text: 'def «name»\\n  «body»\\nend', symbol: '' }, 'x', { text: '?', isUnread: true }],
    body: ['x', '«item»', { text: 'a(<<T, <<U)', after: '  «item»\\nT' }, '«|»=begin'],
  },
}`;

describe('隨機產生程式核對偵測結果（npm run detection:random）', function () {
  this.timeout(120_000);

  it('同一個種子每次產生的內容都相同，換種子就不同', () => {
    const got = runModule(`
      const { written } = await import(${moduleUrl('random/checks.mjs')});
      const { rendered } = await import(${moduleUrl('random/grammar.mjs')});
      const { GRAMMARS } = await import(${moduleUrl('random/grammars/index.mjs')});
      const all = (seed) => GRAMMARS.map((_, at) => [0, 1, 2].map((number) => { const { tree, layout } = written(at, number, seed); return rendered(tree, layout).text; }).join('')).join('');
      console.log(JSON.stringify([all(1) === all(1), all(1) === all(2)]));`);
    assert.deepStrictEqual(got, [true, false]);
  });

  it('排版：接在後面的內容放在下一行，巢狀的內容跟著縮排，記下每個函式的行號', () => {
    const got = runModule(`
      const { compiled, rendered } = await import(${moduleUrl('random/grammar.mjs')});
      const name = (text) => ({ rule: 'name', parts: [text], after: [] });
      const node = (parts, more = {}) => ({ rule: 'item', parts, after: [], ...more });
      const inner = node(['def ', name('b'), '\\n  a(<<T, 1)\\nend'], { symbol: 'self.' });
      const here = node(['a(<<T)'], { after: ['def no\\nT'] });
      const tree = node(['def ', name('a'), '\\n  ', here, ' + 1\\n  ', inner, '\\n  ', { rule: '|', parts: [], after: [] }, '=begin\\nend'], { symbol: '' });
      compiled(${GRAMMAR});
      console.log(JSON.stringify([rendered(tree), rendered(tree, { indent: 'none', newline: '\\r\\n', endsWithNewline: false }).text, rendered(tree, { hidesNames: true }).text.split('\\n')[0]]));`);
    assert.deepStrictEqual(got, [
      {
        text: 'def a\n  a(<<T) + 1\ndef no\nT\n  def b\n    a(<<T, 1)\n  end\n=begin\nend\n',
        symbols: [{ name: 'self.b', line: 4, endLine: 6 }, { name: 'a', line: 0, endLine: 8 }],
      },
      'def a\r\na(<<T) + 1\r\ndef no\r\nT\r\ndef b\r\na(<<T, 1)\r\nend\r\n=begin\r\nend',
      'def name',
    ]);
  });

  it('縮小：留下仍然會出錯的最小內容', () => {
    const got = runModule(`
      const { compiled, derived, rendered, shrunk } = await import(${moduleUrl('random/grammar.mjs')});
      const { seeded } = await import(${moduleUrl('random/seeded.mjs')});
      const grammar = compiled(${GRAMMAR});
      const isWrong = (tree) => /def [^]*def [^]*<<T/.test(rendered(tree).text);
      const found = [];
      for (let seed = 0; found.length < 5; seed++) {
        const tree = derived(grammar, 'file', 200, seeded(seed), { next: 1 });
        if (isWrong(tree)) {
          found.push(rendered(await shrunk(grammar, tree, isWrong, 4000), { hidesNames: true }).text);
        }
      }
      console.log(JSON.stringify(found));`) as string[];
    assert.ok(got.every((text) => text.split('\n').length <= 9 && !text.includes('?')), got.join('\n---\n'));
  });

  it('樣板寫錯時說明是哪一個', () => {
    const got = runModule(`
      const { compiled } = await import(${moduleUrl('random/grammar.mjs')});
      const message = (rules) => { try { compiled({ id: 'demo', start: 'a', rules }); return ''; } catch (err) { return err.message; } };
      console.log(JSON.stringify([message({ a: ['«b»'] }), message({ a: ['x«a»'] }), message({ a: ['x«a»', ''] })]));`);
    assert.deepStrictEqual(got, ['demo 的樣板用到沒有定義的「b」。', 'demo 的「a」每一種寫法都會無限延伸，請加一種不包含自己的寫法。', '']);
  });

  it('抽查已知答案的語言是不是合法的程式，不合法時不算核對過', () => {
    const got = runModule(`
      const { createRequire } = await import('module');
      const { loadEngine, ROOT } = await import(${moduleUrl('common.mjs')});
      const { checkPrograms } = await import(${moduleUrl('random/checks.mjs')});
      const { GRAMMARS } = await import(${moduleUrl('random/grammars/index.mjs')});
      const engine = createRequire(import.meta.url)(loadEngine(ROOT, 'detection-after').file);
      const at = GRAMMARS.findIndex(({ id }) => id === 'ruby');
      GRAMMARS[at] = { ...GRAMMARS[at], rules: { file: ['x = )('] } };
      const results = await checkPrograms([0, 1, 20].map((number) => ({ at, number })), { programs: {}, seed: 1 }, engine);
      console.log(JSON.stringify(results.map(({ wasJudged, isUnread }) => [wasJudged, !!isUnread])));`);
    assert.deepStrictEqual(got, [[true, true], [false, false], [true, true]]);
  });

  it('#if 的樣板裡，#else 後面不會再接 #elif', () => {
    const got = runModule(`
      const { written } = await import(${moduleUrl('random/checks.mjs')});
      const { rendered } = await import(${moduleUrl('random/grammar.mjs')});
      const { GRAMMARS } = await import(${moduleUrl('random/grammars/index.mjs')});
      const texts = GRAMMARS.flatMap(({ id }, at) => (['cpp', 'objc'].includes(id) ? Array.from({ length: 800 }, (_, number) => written(at, number, 42)) : [])).map(({ tree }) => rendered(tree).text);
      console.log(JSON.stringify([texts.filter((text) => /#elif/.test(text)).length > 20, texts.filter((text) => /#else\\n[^\\n]*\\(long a\\)\\s*\\{\\s*#elif/.test(text)).length]));`);
    assert.deepStrictEqual(got, [true, 0]);
  });

  it('編輯模擬選檔案時和列出的順序無關，讀不到的檔案跳過', () => {
    const got = runModule(`
      const { chosenFrom } = await import(${moduleUrl('edits/index.mjs')});
      const files = ['package.json', 'README.md', 'AGENTS.md', 'tsconfig.json', 'no-such-file'];
      console.log(JSON.stringify([chosenFrom(files, 2, 5), chosenFrom([...files].reverse(), 2, 5), chosenFrom(files, 9, 5).length]));`) as [string[], string[], number];
    assert.deepStrictEqual(got[0], got[1]);
    assert.strictEqual(got[2], 4);
  });

  it('每種可以核對的語言都有樣板，不必安裝程式就能核對的語言全部一致', () => {
    const got = runModule(`
      const { SOURCES } = await import(${moduleUrl('sources.mjs')});
      const { GRAMMARS } = await import(${moduleUrl('random/grammars/index.mjs')});
      console.log(JSON.stringify([SOURCES.filter(({ id }) => !GRAMMARS.some((grammar) => grammar.id === id)).map(({ id }) => id), SOURCES.filter((source) => !source.find && source.id !== 'scala').map(({ id }) => id)]));`) as [string[], string[]];
    assert.deepStrictEqual(got[0], []);
    const r = run('random', ...got[1], '--seed', '20261225', '--count', '60');
    assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
    assert.strictEqual(r.out.match(/全部一致/g)?.length, got[1].length, r.out);
  });

  it('偵測錯誤時列出縮小後的例子、行號與重現用的種子，並以失敗結束', () => {
    const r = run('random', 'typescript', '--seed', '7', '--count', '400', '--ref', 'v0.19.0');
    assert.strictEqual(r.code, 2, `${r.out}${r.err}`);
    for (const [name] of r.out.matchAll(/random-typescript-7-\d+\.tsx?/g)) {
      fs.rmSync(path.join(ROOT, 'out', 'tools', name));
    }
    assert.match(r.out, /要重現同樣的結果請加上 --seed 7 --count 400 --ref v0\.19\.0/);
    assert.match(r.out, /\d+ 個程式不一致/);
    assert.match(r.out, /第 \d+ 行：.+\n +縮小後的例子.*，原本的內容存在 .*random-typescript-7-\d+\.tsx?：\n +\| /);
  });

  it('參數不對時說明原因', () => {
    const cases: [string[], RegExp][] = [
      [['random', 'cobol'], /不能隨機產生的語言：cobol。可用：typescript/],
      [['random', '--count', '0'], /--count 要是 1 以上的整數/],
      [['random', '--seed', 'x'], /--seed 要是 0 以上的整數/],
      [['edits', 'cobol'], /沒有範例檔案的語言：cobol/],
      [['edits', '--files', '1.5'], /--files 要是 1 以上的整數/],
      [['edits', '--speed', '1'], /看不懂的參數/],
    ];
    for (const [args, message] of cases) {
      const r = run(...args);
      assert.strictEqual(r.code, 1, args.join(' '));
      assert.match(r.err, message);
    }
  });
});

describe('模擬寫到一半的編輯（npm run detection:edits）', function () {
  this.timeout(120_000);

  it('只算沒有被改到、也不緊接在旁邊的函式；比舊版差的會列出來', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-edits-'));
    try {
      const file = path.join(dir, 'a.py');
      fs.writeFileSync(file, Array.from({ length: 12 }, (_, i) => `def f${i}():\n    return ${i}\n\n\n`).join(''));
      const got = runModule(`
        const { editFile } = await import(${moduleUrl('edits/editFile.mjs')});
        const { loadEngine, ROOT } = await import(${moduleUrl('common.mjs')});
        const engine = loadEngine(ROOT, 'detection-after');
        const broken = { ...engine, detectSymbols: (text, ...others) => text === ${JSON.stringify(fs.readFileSync(file, 'utf8'))} ? engine.detectSymbols(text, ...others) : { symbols: [] } };
        const file = ${JSON.stringify(file)};
        const [same, worse, again] = [editFile(file, 3, engine, engine), editFile(file, 3, engine, broken), editFile(file, 3, engine, broken)];
        console.log(JSON.stringify([same.functions > 20, same.functions < 48, same.wrongAfter - same.wrongBefore, same.worse.length, worse.wrongAfter === worse.functions, worse.worse.length > 0, JSON.stringify(worse) === JSON.stringify(again)]));`);
      assert.deepStrictEqual(got, [true, true, 0, 0, true, true, true]);
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });

  it('用本專案的程式和 0.19.0 比較，結果有列出數量與種子', () => {
    const r = run('edits', 'typescript', '--seed', '5', '--files', '40');
    assert.ok(r.code === 0 || r.code === 2, `${r.out}${r.err}`);
    assert.match(r.out, /要重現同樣的結果請加上 --seed 5 --files 40/);
    assert.match(r.out, /TypeScript／JavaScript：\d+ 個沒有被改到的函式，v[\d.]+ 弄錯 \d+ 個，現在弄錯 \d+ 個/);
  });
});
