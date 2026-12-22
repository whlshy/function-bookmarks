import { execFileSync } from 'child_process';
import * as fs from 'fs';
import { createRequire } from 'module';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { parseArgs } from 'util';
import { isMainThread, parentPort, Worker, workerData } from 'worker_threads';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'out', 'tools');
const DEFAULT_DIRS = ['test', 'src', 'node_modules'];
const MAX_FILE_BYTES = 300_000;
const MAX_DIFFS_SHOWN = 12;
const DAMAGED_COPIES = 3;
const REGEX_REPEATS = 2000;
const REGEX_SLOW_MS = 400;
const REGEX_STUCK_MS = 15_000;

const USAGE = `用法：
  npm run detection:compare -- [--ref <版本或 commit>] [--seconds <秒數>] [資料夾…]
      拿目前的偵測結果和舊版（預設是最近一個版本標籤）逐檔比對。
      每個檔案另外比對 ${DAMAGED_COPIES} 份隨機刪掉幾行的內容。發布前、改過偵測規則或引擎後必跑。
      預設資料夾：${DEFAULT_DIRS.join('、')}
  npm run detection:regex -- [語言…]
      用大量重複的符號測試每種語言，找出會讓正規表示式卡住的寫法。`;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readArgs(args, options = {}) {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: { ...options, help: { type: 'boolean', short: 'h' } } });
  } catch (err) {
    fail(`看不懂的參數：${err.message.split('. ')[0]}\n\n${USAGE}`);
  }
  if (parsed.values.help) {
    console.log(USAGE);
    process.exit(0);
  }
  return parsed;
}

function load(root, name) {
  fs.mkdirSync(OUT, { recursive: true });
  const outfile = path.join(OUT, `${name}.cjs`);
  esbuild.buildSync({
    stdin: {
      contents: `
        export { detectSymbols } from './src/detection/engine';
        export { BUILTIN_RULES, LANGUAGES } from './src/detection/languages';
        export { languageForPath } from './src/util/paths';`,
      resolveDir: root,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile,
    logLevel: 'error',
    nodePaths: [path.join(ROOT, 'node_modules')],
  });
  return createRequire(import.meta.url)(outfile);
}

function checkout(ref) {
  let commit;
  try {
    commit = execFileSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    fail(`找不到版本 ${ref}。用 git tag 看有哪些版本，或直接給 commit。`);
  }
  const dir = path.join(OUT, `src-${commit.slice(0, 12)}`);
  if (!fs.existsSync(path.join(dir, 'src'))) {
    fs.mkdirSync(dir, { recursive: true });
    const tar = path.join(dir, 'source.tar');
    execFileSync('git', ['archive', '--format=tar', '-o', tar, commit, 'src'], { cwd: ROOT });
    execFileSync('tar', ['-xf', 'source.tar'], { cwd: dir });
    fs.rmSync(tar);
  }
  return dir;
}

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!['.git', '.vscode-test', 'out'].includes(e.name)) {
        yield* walk(full);
      }
    } else if (e.isFile()) {
      yield full;
    }
  }
}

function randomFrom(seed) {
  let s = seed;
  return (n) => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s % n;
  };
}

function damaged(text, random) {
  const lines = text.split('\n');
  for (let i = 0; i < 3 && lines.length > 1; i++) {
    lines.splice(random(lines.length), 1 + random(3));
  }
  return lines.join('\n');
}

function shape(symbols) {
  return symbols.map((s) => [s.name, s.kind, s.startLine, s.nameLine, s.endLine, s.startOffset, s.endOffset, shape(s.children)]);
}

function listed(symbols, parent = '') {
  return symbols.flatMap((s) => {
    const name = parent + s.name;
    return [`${s.kind} ${name}（第 ${s.startLine + 1} 到 ${s.endLine + 1} 行，名稱在第 ${s.nameLine + 1} 行）`, ...listed(s.children, `${name}.`)];
  });
}

function explain(was, now) {
  const [before, after] = [listed(was), listed(now)];
  const gone = before.filter((s) => !after.includes(s));
  const added = after.filter((s) => !before.includes(s));
  if (!gone.length && !added.length) {
    return ['函式與行號相同，只有起訖字元位置或上下層不同'];
  }
  const some = (label, list) => (list.length ? [`${label}：${list.slice(0, 2).join('、')}${list.length > 2 ? ` 等 ${list.length} 個` : ''}`] : []);
  return [...some('舊版有、現在沒有', gone), ...some('現在才有', added)];
}

function compare(args) {
  const { values, positionals } = readArgs(args, { ref: { type: 'string' }, seconds: { type: 'string', default: '100' } });
  const ref = values.ref ?? execFileSync('git', ['describe', '--tags', '--abbrev=0'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const seconds = Number(values.seconds);
  if (!(seconds > 0)) {
    fail('--seconds 要是大於 0 的數字。');
  }
  const dirs = positionals.length ? positionals.map((d) => path.resolve(d)) : DEFAULT_DIRS.map((d) => path.join(ROOT, d));
  const missing = dirs.filter((d) => !fs.existsSync(d));
  if (missing.length) {
    fail(`找不到資料夾：${missing.join('、')}`);
  }
  const before = load(checkout(ref), 'detection-before');
  const after = load(ROOT, 'detection-after');
  const deadline = Date.now() + seconds * 1000;
  const random = randomFrom(20261222);
  const perLanguage = new Map();
  const diffs = [];
  let checked = 0;
  let timedOut = false;
  const symbols = (engine, text, languageId) => engine.detectSymbols(text, languageId, engine.BUILTIN_RULES).symbols;
  const outline = (engine, text, languageId) => JSON.stringify(shape(symbols(engine, text, languageId)));

  outer: for (const dir of dirs) {
    for (const file of walk(dir)) {
      if (Date.now() > deadline) {
        timedOut = true;
        break outer;
      }
      if (!after.languageForPath(file) || fs.statSync(file).size > MAX_FILE_BYTES) {
        continue;
      }
      const text = fs.readFileSync(file, 'utf8');
      const [was, now] = [before.languageForPath(file, text), after.languageForPath(file, text)];
      if (!now) {
        continue;
      }
      perLanguage.set(now, (perLanguage.get(now) ?? 0) + 1);
      checked++;
      if (was !== now) {
        diffs.push(`${path.relative(ROOT, file)}：語言 ${was ?? '不支援'} → ${now}`);
        continue;
      }
      const texts = [text, ...Array.from({ length: DAMAGED_COPIES }, () => damaged(text, random))];
      const changed = texts.findIndex((t) => outline(before, t, now) !== outline(after, t, now));
      if (changed >= 0) {
        const saved = path.join(OUT, `diff-${diffs.length}${path.extname(file)}`);
        fs.writeFileSync(saved, texts[changed]);
        diffs.push(`${path.relative(ROOT, file)}（${now}）${changed ? '，刪掉幾行後' : ''}結果不同，內容存在 ${path.relative(ROOT, saved)}${explain(symbols(before, texts[changed], now), symbols(after, texts[changed], now)).map((line) => `\n      ${line}`).join('')}`);
      }
    }
  }

  const languages = [...perLanguage].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${id} ${n}`);
  console.log(`和 ${ref} 比對了 ${checked} 個檔案，每個檔案 ${1 + DAMAGED_COPIES} 種內容（${languages.join('、')}）`);
  if (timedOut) {
    console.log(`已到 ${seconds} 秒上限，後面的檔案沒有比對。要比完可以加大 --seconds，或指定較小的資料夾。`);
  }
  if (diffs.length) {
    console.log(`${diffs.length} 個檔案的結果改變了：\n${diffs.slice(0, MAX_DIFFS_SHOWN).map((d) => `  ${d}`).join('\n')}`);
    console.log('請逐一確認是刻意的改進，不是改壞了。');
    process.exit(2);
  }
  console.log('結果完全相同。');
}

const HEADS = {
  dockerfile: ['FROM '],
  makefile: ['a ', 'define '],
  bat: [':a'],
  cmake: ['function('],
  terraform: ['resource "a" "b" '],
  perl: ['sub foo ', 'package A '],
  astro: ['---\nfunction a', '<script '],
  hlsl: ['float4 f(', 'cbuffer A '],
  glsl: ['layout(a) uniform ', 'vec3 f'],
  shaderlab: ['Shader "a" '],
  solidity: ['contract A is ', 'function f('],
  gdscript: ['func f(', '@a '],
  graphql: ['type A ', 'union U = ', 'type A\n'],
  prisma: ['model A '],
  blade: ["@section('a')", '@php '],
  matlab: ['function [', 'function y = f', 'classdef ('],
  julia: ['f(', 'f(x)::', 'f(x) where ', 'function f('],
  FortranFreeForm: ['integer ', 'type, ', 'subroutine a'],
  FortranFixedForm: ['      REAL '],
  systemverilog: ['function ', 'module ', 'import "DPI-C" ', 'extern '],
  fsharp: ['let ', 'and ', 'type ', 'member ', 'let f '],
  vb: ['Public ', 'Sub A(', 'x = Function('],
  vba: ['Public Type ', 'Declare '],
  javascript: ['function a', 'const a = ', 'class A ', 'export default '],
  typescript: ['function a<', 'const a: ', 'class A<'],
  python: ['def f(', 'class A(', '@a\n'],
  java: ['public ', 'class A<', '@A('],
  csharp: ['public ', 'class A : ', '[A] '],
  kotlin: ['fun <', 'class A('],
  cpp: ['template<', 'int f(', 'class A : '],
  c: ['static ', 'struct a '],
  go: ['func (', 'type A '],
  rust: ['pub fn f<', 'impl<'],
  php: ['<?php function f(', '<?php class A '],
  ruby: ['def a', 'class A '],
  swift: ['func f<', 'class A: '],
  groovy: ['def ', 'class A '],
  sql: ['CREATE PROCEDURE a ', 'CREATE FUNCTION a('],
  shellscript: ['a', 'function a '],
};
const PARTS = [
  ':a() ', '(', ')', '()', '[a]', '[', '<a>', '<', '{', 'a ', 'a.b', '@a ', '@a(b) ', '--x=y ', '\\\n', '"a" ', '"', "'", '`', '/', '// ', '/* */',
  '計算', '計算 ', '計算(', '總額.', '| A ', '& A ', '\n', ' \n', 'a, ', 'pure ', 'public ', 'rec ', '[<A>] ', '#(1) ', '<A> _\n', '(a)(b)', 'as x ', '$(', '${', '%', '#', '-- ', '\t', ' = ', '::', 'a: b ',
];

async function regex(args) {
  const { positionals } = readArgs(args);
  const { LANGUAGES } = load(ROOT, 'detection-after');
  const known = [...new Set(LANGUAGES.flatMap((l) => Object.keys(l.syntax)))];
  const unknown = positionals.filter((p) => !known.includes(p));
  if (unknown.length) {
    fail(`不認得的語言：${unknown.join('、')}。可用：${known.join('、')}`);
  }
  const queue = positionals.length ? positionals : known;
  const total = queue.length;
  const problems = [];
  const next = async () => {
    for (let languageId = queue.shift(); languageId; languageId = queue.shift()) {
      await new Promise((done) => {
        const worker = new Worker(fileURLToPath(import.meta.url), { workerData: languageId });
        let last = '';
        let timer;
        const arm = () => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            problems.push(`${languageId} 卡住超過 ${REGEX_STUCK_MS / 1000} 秒：${last}`);
            void worker.terminate();
          }, REGEX_STUCK_MS);
        };
        arm();
        worker.on('message', (m) => {
          if (m.slow) {
            problems.push(`${languageId} ${m.slow}`);
          } else {
            last = m.start;
            arm();
          }
        });
        worker.on('error', (err) => problems.push(`${languageId} 出錯：${err.message}`));
        worker.on('exit', () => {
          clearTimeout(timer);
          done();
        });
      });
    }
  };
  await Promise.all([next(), next(), next()]);
  if (problems.length) {
    console.log(`${problems.length} 個寫法太慢：\n${problems.map((p) => `  ${p}`).join('\n')}`);
    console.log('常見原因是規則裡有兩個相鄰、可以比對同樣文字的重複（例如 \\s*\\s* 或 (a|b)*c*），請合併或限制次數。');
    process.exit(2);
  }
  console.log(`${total} 種語言都正常。`);
}

function regexWorker(languageId) {
  const { detectSymbols, BUILTIN_RULES } = createRequire(import.meta.url)(path.join(OUT, 'detection-after.cjs'));
  for (const head of HEADS[languageId] ?? ['']) {
    for (const part of PARTS) {
      for (const prefix of [head, `${head}x `]) {
        const label = `${JSON.stringify(prefix)} 接 ${JSON.stringify(part)} 重複 ${REGEX_REPEATS} 次`;
        parentPort.postMessage({ start: label });
        const start = performance.now();
        detectSymbols(`${prefix}${part.repeat(REGEX_REPEATS)}\nx\n`, languageId, BUILTIN_RULES);
        const ms = performance.now() - start;
        if (ms > REGEX_SLOW_MS) {
          parentPort.postMessage({ slow: `${label}：${Math.round(ms)} 毫秒` });
        }
      }
    }
  }
}

if (isMainThread) {
  const [task, ...rest] = process.argv.slice(2);
  if (['--help', '-h', 'help'].includes(task)) {
    console.log(USAGE);
  } else if (task === 'compare') {
    compare(rest);
  } else if (task === 'regex') {
    await regex(rest);
  } else {
    fail(USAGE);
  }
} else {
  regexWorker(workerData);
}
