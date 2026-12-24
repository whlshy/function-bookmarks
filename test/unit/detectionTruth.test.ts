import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';

const ROOT = path.resolve(__dirname, '../../..');

function truth(...args: string[]) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'detection.mjs'), 'truth', ...args], { cwd: ROOT, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

describe('用語言本身的解析器核對偵測結果（npm run detection:truth）', function () {
  this.timeout(120_000);

  it('本專案的程式：函式名稱與結尾都和 TypeScript 解析的結果一致', () => {
    const r = truth('typescript', ...['src', 'test', 'scripts'].flatMap((d) => ['--dir', path.join(ROOT, d)]));
    assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
    assert.match(r.out, /個函式，全部一致/);
  });

  it('漏抓、結尾錯、名稱錯、多抓都算不一致', () => {
    const symbol = (name: string, nameLine: number, endLine: number, nameStartCol = 0) => ({ name, nameLine, endLine, nameStartCol, startLine: nameLine, ruleId: 'ts-function' });
    const input = {
      answers: [
        { name: 'missed', line: 0, column: 0, endLine: 1 },
        { name: 'short', line: 2, column: 0, endLine: 5 },
        { name: 'calculateTotal', line: 6, column: 0, endLine: 7 },
        { name: 'right', line: 8, column: 0, endLine: 9 },
        { name: 'nameOnly' },
      ],
      found: [symbol('short', 2, 3), symbol('c', 6, 7), symbol('right', 8, 9), symbol('nameOnly', 10, 11), symbol('known', 12, 12), symbol('extra', 13, 13)],
    };
    const script = `
      const { problemsIn } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts/detection/checking.mjs')).href)});
      const { answers, found } = ${JSON.stringify(input)};
      const rangeProblem = async (s) => (s.name === 'right' ? '範圍不完整' : undefined);
      console.log(JSON.stringify((await problemsIn({ answers, isName: (s) => s.name === 'known', rangeProblem }, found)).map(({ line, what }) => [line, what])));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: ROOT, encoding: 'utf8' });
    assert.deepStrictEqual(JSON.parse(r.stdout || r.stderr), [
      [0, '沒有偵測到 missed'],
      [2, 'short 的結尾應該在第 6 行，偵測成第 4 行'],
      [6, '沒有偵測到 calculateTotal'],
      [6, 'c 不是函式或類別，卻被偵測到'],
      [13, 'extra 不是函式或類別，卻被偵測到'],
      [8, '範圍不完整'],
    ]);
  });

  it('TypeScript 的答案：函式、類別、事件算對，一般變數與沒有內容的宣告算多抓', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-truth-'));
    try {
      fs.writeFileSync(path.join(dir, 'a b.ts'), 'interface I {\n  foo(): { a: number };\n}\nconst count = 1;\nclass A {\n  b() {\n    for (const f = () => 1; false; ) {\n    }\n  }\n}\nel.onclick = () => {\n};\n');
      const script = `
        const { typescript } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts/detection/answersTypescript.mjs')).href)});
        const [file] = typescript.filesIn([${JSON.stringify(dir)}]).map((path) => typescript.answerFor(path, () => 'typescript'));
        const at = (nameLine, nameStartCol, ruleId = 'ts-method') => file.isName({ nameLine, nameStartCol, ruleId });
        console.log(JSON.stringify([file.answers.map((a) => a.name), at(1, 2), at(3, 6), at(4, 6), at(5, 2), at(6, 15), at(10, 0, 'js-on-prop'), at(5, 2, 'js-on-prop')]));`;
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: ROOT, encoding: 'utf8' });
      assert.deepStrictEqual(JSON.parse(r.stdout || r.stderr), [['A', 'b'], false, false, true, true, true, true, false]);
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });

  it('參數不對時說明原因，不會當成核對通過', () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-truth-'));
    try {
      const cases: [string[], RegExp][] = [
        [['cobol'], /不能核對的語言：cobol。可用：typescript/],
        [['typescript', '--dir', path.join(empty, 'missing')], /找不到資料夾/],
        [['typescript', '--dir', empty], /沒有找到可以核對的函式/],
        [['perl', '--dir', empty], /只用 Perl 內建的程式庫/],
        [['--file', 'x'], /看不懂的參數/],
      ];
      for (const [args, message] of cases) {
        const r = truth(...args);
        assert.strictEqual(r.code, 1, args.join(' '));
        assert.match(r.err, message);
      }
    } finally {
      fs.rmSync(empty, { recursive: true });
    }
  });

  function inFiles<T>(files: Record<string, string>, run: (dir: string) => T): T {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-truth-'));
    try {
      for (const [name, content] of Object.entries(files)) {
        fs.writeFileSync(path.join(dir, name), content);
      }
      return run(dir);
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  }

  function runModule(script: string): unknown {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: ROOT, encoding: 'utf8' });
    return JSON.parse(r.stdout || JSON.stringify(r.stderr));
  }

  const moduleUrl = (name: string) => JSON.stringify(pathToFileURL(path.join(ROOT, 'scripts/detection', name)).href);

  it('用內附的解析器核對的語言，不必安裝那些語言', () => {
    const files = {
      'a.go': 'package a\n\nfunc (t *T[K]) b() {\n}\n\ntype c struct {\n}\n',
      'a.java': 'class A {\n  void b() {\n  }\n}\n',
      'a.cs': 'namespace N {\n  class A {\n    int B() => 1;\n  }\n}\n',
      'a.php': '<?php\nclass A {\n  function b() {\n  }\n}\n',
      'a.rb': 'class A\n  def b\n  ensure\n  end\nend\n',
      'a.rs': "impl<'a> A for &'a B {\n  fn b() {\n  }\n}\n",
      'a.c': 'static int\na(void)\n{\n}\n',
      'b.cpp': 'class A {\n  operator bool() {\n  }\n};\nTEST(C, D) {\n}\n',
      'a.m': '@implementation A (B)\n- (void)c:(int)d :(int)e f:(int)g {\n}\n@end\n',
    };
    inFiles(files, (dir) => {
      const r = truth('go', 'java', 'csharp', 'php', 'ruby', 'rust', 'cpp', 'objc', '--dir', dir);
      assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
      assert.deepStrictEqual(r.out.match(/\d+ 個函式，全部一致/g), ['2 個函式，全部一致', '2 個函式，全部一致', '3 個函式，全部一致', '2 個函式，全部一致', '2 個函式，全部一致', '2 個函式，全部一致', '4 個函式，全部一致', '2 個函式，全部一致']);
    });
  });

  it('解析器只看得懂一部分的檔案：完整的函式照樣核對，看不懂的地方不算多抓', () => {
    inFiles({ 'a.java': 'class A {\n  void b() {\n  }\n  void c( {\n  }\n}\nclass D {\n  void e() {\n  }\n}\n' }, (dir) => {
      const r = truth('java', '--dir', dir);
      assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
      assert.match(r.out, /只核對一部分 1 個/);
    });
  });

  it('Shell 的多行文字：引號裡的不算、同一行可以有兩段、只有減號會忽略縮排', () => {
    const cases: [string, string][] = [
      ['a ()\n    echo "<<EOF "\nb ()\n', 'a ()\n    echo "<<EOF "\nb ()\n'],
      ['cat <<A <<B\nx\nA\nfake ()\nB\nb ()', 'cat <<A <<B\nb ()'],
      ['cat <<EOF\n\tEOF\nfake ()\nEOF\nb ()', 'cat <<EOF\nb ()'],
      ['cat <<-EOF\n\tEOF\nb ()', 'cat <<-EOF\nb ()'],
      ['cat <<<x\n((y = 1 << 2))\nb ()', 'cat <<<x\n((y = 1 << 2))\nb ()'],
    ];
    const got = runModule(`const { withoutHeredocs } = await import(${moduleUrl('answersShell.mjs')}); console.log(JSON.stringify(${JSON.stringify(cases.map(([printed]) => printed))}.map(withoutHeredocs)));`);
    assert.deepStrictEqual(got, cases.map(([, kept]) => kept));
  });

  it('檔案很多時分給多個執行緒：每個檔案都核對到', () => {
    const files = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`a${i}.java`, 'class A {\n  void b() {\n  }\n}\n']));
    inFiles(files, (dir) => {
      const r = truth('java', '--dir', dir);
      assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
      assert.match(r.out, /250 個檔案、500 個函式，全部一致/);
    });
  });

  it('多個執行緒的結果照檔案順序排列；超過時間就不再分配；工作出錯時整個停止', () => {
    const worker = `
      import { answerBatches } from ${moduleUrl('batches.mjs')};
      answerBatches((files, start) => files.map((file, i) => {
        if (file === 'broken') {
          throw new Error('讀不到');
        }
        if (file === 'stopped') {
          process.exit(3);
        }
        return [file, start + i];
      }));`;
    inFiles({ 'worker.mjs': worker }, (dir) => {
      const got = runModule(`
        const { inWorkers } = await import(${moduleUrl('batches.mjs')});
        const script = ${JSON.stringify(path.join(dir, 'worker.mjs'))};
        const files = Array.from({ length: 250 }, (_, i) => 'file' + i);
        const all = await inWorkers(script, {}, files);
        const late = await inWorkers(script, {}, files, 0);
        const broken = await inWorkers(script, {}, [...files, 'broken']).catch((err) => err.message);
        const stopped = await inWorkers(script, {}, ['stopped', ...files]).catch((err) => err.message);
        console.log(JSON.stringify([all.isFinished, all.results.flat().every(([file, i]) => file === files[i]), all.results.flat().length, late, broken, stopped]));`);
      assert.deepStrictEqual(got, [true, true, 250, { results: [], isFinished: false }, '讀不到', '核對用的執行緒提早結束（代碼 3）。']);
    });
  });

  it('沒有指定語言時，略過資料夾裡沒有的語言；一個都沒有才算失敗', () => {
    inFiles({ 'a.ts': 'function a() {\n}\n', 'b.RB': 'def b\nend\n' }, (dir) => {
      const r = truth('--dir', dir);
      assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
      assert.deepStrictEqual(r.out.match(/^.+：1 個檔案、1 個函式，全部一致$/gm)?.length, 2, r.out);
      assert.strictEqual(truth('go', '--dir', dir).code, 1);
    });
    inFiles({ 'a.txt': '' }, (dir) => {
      const r = truth('--dir', dir);
      assert.strictEqual(r.code, 1);
      assert.match(r.err, /沒有找到可以核對的函式/);
    });
  });

  it('新舊比較：以前支援、現在不支援的語言也會列出來', () => {
    inFiles({ 'a.py': 'def a():\n  pass\n' }, (dir) => {
      const got = runModule(`
        const { compareFile } = await import(${moduleUrl('compareFiles.mjs')});
        const engine = (languageId) => ({ languageForPath: () => languageId });
        const compared = (was, now) => compareFile(${JSON.stringify(path.join(dir, 'a.py'))}, 0, engine(was), engine(now));
        console.log(JSON.stringify([compared('python', undefined), compared(undefined, 'python'), compared(undefined, undefined) ?? null].map((c) => c && [c.languageId, c.diff.split('：語言 ')[1]])));`);
      assert.deepStrictEqual(got, [['python', 'python → 不支援'], ['python', '不支援 → python'], null]);
    });
  });

  it('下載的解析器：只下載一次；內容和預期不同或下載失敗時不使用', () => {
    const script = `
      const { createServer } = await import('http');
      const { createHash } = await import('crypto');
      const fs = await import('fs');
      const os = await import('os');
      const path = await import('path');
      const { downloadedFile } = await import(${moduleUrl('samples.mjs')});
      const place = path.join(os.tmpdir(), 'function-bookmarks-samples');
      let served = 0;
      const server = createServer((request, response) => {
        served++;
        response.statusCode = request.url === '/missing.wasm' ? 404 : 200;
        response.end('parser');
      });
      await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
      const sha256 = createHash('sha256').update('parser').digest('hex');
      const from = (name, hash = sha256) => ({ url: 'http://127.0.0.1:' + server.address().port + '/' + name, sha256: hash });
      const files = [await downloadedFile(from('a.wasm')), await downloadedFile(from('a.wasm'))];
      const failures = [];
      process.exit = (code) => { throw new Error('exit ' + code); };
      console.error = (message) => failures.push(message.includes('下載') && message.includes('.wasm'));
      for (const bad of [from('b.wasm', '0'.repeat(64)), from('missing.wasm')]) {
        failures.push(await downloadedFile(bad).then(() => 'used', (err) => err.message));
      }
      console.log(JSON.stringify([files[0] === files[1], fs.readFileSync(files[0], 'utf8'), served, failures, fs.readdirSync(place).length]));
      server.close();`;
    inFiles({}, (dir) => {
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, TEMP: dir, TMP: dir, TMPDIR: dir } });
      assert.deepStrictEqual(JSON.parse(r.stdout || JSON.stringify(r.stderr)), [true, 'parser', 3, [true, 'exit 1', true, 'exit 1'], 1]);
    });
  });

  it('Dart 用內附的解析器核對：建構子到分號，沒寫回傳型別的函式也要核對', () => {
    inFiles({ 'a.dart': 'class A {\n  A.b(this.c)\n      : d = 1\n  ;\n  e() {\n  }\n  int get f => 1;\n}\nmain() {\n}\nvoid g() {\n}\n' }, (dir) => {
      const r = truth('dart', '--dir', dir);
      assert.strictEqual(r.code, 0, `${r.out}${r.err}`);
      assert.match(r.out, /6 個函式，全部一致/);
    });
  });

  it('兩個工作同時準備同一份檔案時，後完成的沿用先完成的', () => {
    inFiles({}, (dir) => {
      const got = runModule(`
        const fs = await import('fs');
        const { moveInto } = await import(${moduleUrl('common.mjs')});
        const at = (name) => ${JSON.stringify(dir.replace(/\\/g, '/'))} + '/' + name;
        for (const name of ['one', 'two']) {
          fs.mkdirSync(at(name));
          fs.writeFileSync(at(name + '/file'), name);
          moveInto(at(name), at('done'));
        }
        console.log(JSON.stringify([fs.readdirSync(at('')), fs.readFileSync(at('done/file'), 'utf8')]));`);
      assert.deepStrictEqual(got, [['done'], 'one']);
    });
  });
});
