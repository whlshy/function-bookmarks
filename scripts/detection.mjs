import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { isMainThread, parentPort, Worker, workerData } from 'worker_threads';
import { leaveRoomForOthers } from './detection/batches.mjs';
import { fail, loadEngine, readArgs, ROOT } from './detection/common.mjs';
import { compare, DEFAULT_DIRS } from './detection/compare.mjs';
import { DAMAGED_COPIES } from './detection/compareFiles.mjs';
import { DEFAULT_FILES, edits } from './detection/edits/index.mjs';
import { DEFAULT_COUNT, random } from './detection/random/index.mjs';
import { LANGUAGES } from './detection/treeSitter/index.mjs';
import { truth } from './detection/truth.mjs';

const REGEX_REPEATS = 2000;
const REGEX_SLOW_MS = 400;
const REGEX_STUCK_MS = 15_000;

const USAGE = `用法：
  npm run detection:compare -- [--ref <版本或 commit>] [--seconds <秒數>] [資料夾…]
      拿目前的偵測結果和舊版（預設是最近一個版本標籤）逐檔比對。
      每個檔案另外比對 ${DAMAGED_COPIES} 份隨機刪掉幾行的內容。發布前、改過偵測規則或引擎後必跑。
      預設資料夾：${DEFAULT_DIRS.join('、')}
  npm run detection:regex -- [語言…]
      用大量重複的符號測試每種語言，找出會讓正規表示式卡住的寫法。
  npm run detection:truth -- [語言…] [--dir <資料夾>] [--ref <版本或 commit>]
      用語言本身的解析器逐一核對函式的名稱與結尾，找出一直都偵測錯的寫法。
      不指定語言就全部核對，電腦上沒有的語言會略過並列出來。--ref 改成核對舊版的偵測結果。
      ${LANGUAGES.map((l) => l.label).join('、')} 不必安裝，沒有指定資料夾時會下載公開專案到系統的暫存資料夾（只下載一次）。
      ${LANGUAGES.filter((l) => l.grammar).map((l) => l.label).join('、')} 的解析器也是第一次使用時才下載。
  npm run detection:random -- [語言…] [--count <數量>] [--seed <種子>] [--ref <版本或 commit>]
      隨機產生合法的程式（每種寫法預設 ${DEFAULT_COUNT} 個），用解析器核對偵測結果，找出沒人想到的組合。
      每次的內容都不同；不一致時會縮成最小的例子，並印出種子，用 --seed 就能重現。
  npm run detection:edits -- [語言…] [--files <數量>] [--seed <種子>] [--ref <版本或 commit>]
      模擬寫到一半的狀況：在公開專案的檔案裡刪一行、只打到一半、插入沒有配對的符號，或把名稱換成範本標記，
      再看沒有被改到的函式有沒有跟著錯，和舊版（預設是最近一個版本標籤）比較。每種語言預設最多 ${DEFAULT_FILES} 個檔案。`;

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
  solidity: ['contract A is ', 'function f(', 'receive('],
  zig: ['const A = ', 'const A: ', 'fn f(', 'fn f() ', 'test "'],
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
  kotlin: ['fun <', 'class A(', 'fun a() = ', 'class A {\n  constructor('],
  cpp: ['template<', 'int f(', 'class A : '],
  c: ['static ', 'struct a ', 'TEST(a, '],
  'objective-c': ['@interface A', '@implementation A\n- (a)b', '@implementation A\n- a:', '@protocol A '],
  go: ['func (', 'type A '],
  rust: ['pub fn f<', 'impl<'],
  php: ['<?php function f(', '<?php class A '],
  ruby: ['def a', 'class A '],
  swift: ['func f<', 'class A: ', 'let a = /'],
  groovy: ['def ', 'class A '],
  sql: ['CREATE PROCEDURE a ', 'CREATE FUNCTION a('],
  shellscript: ['a', 'function a '],
  scala: ['def f(', 'def a = ', 'class A[', 'private ', 'x = <a '],
  dart: ['void f(', 'List<', 'class A { A(', 'final a = '],
  lua: ['function a', 'local a', 'local function ', 'a = function('],
  elixir: ['def ', 'def(', 'def unquote(', 'def a, do: ', 'defmodule A', 'test "'],
};
const PARTS = [
  ':a() ', '(', ')', '()', '[a]', '[', '<a>', '<', '{', 'a ', 'a.b', '@a ', '@a(b) ', '--x=y ', '\\\n', '"a" ', '"', "'", '`', '/', '// ', '/* */',
  '計算', '計算 ', '計算(', '總額.', '| A ', '& A ', '\n', ' \n', 'a, ', 'pure ', 'public ', 'rec ', '[<A>] ', '#(1) ', '<A> _\n', '(a)(b)', 'as x ', '$(', '${', '%', '#', '-- ', '\t', ' = ', '::', 'a: b ',
];

async function regex(args) {
  const { positionals } = readArgs(USAGE, args);
  const { LANGUAGES: detected, file: engineFile } = loadEngine(ROOT, 'detection-after');
  const known = [...new Set(detected.flatMap((l) => Object.keys(l.syntax)))];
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
        const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { languageId, engineFile } });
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

function regexWorker({ languageId, engineFile }) {
  const { detectSymbols, BUILTIN_RULES } = createRequire(import.meta.url)(engineFile);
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
  leaveRoomForOthers();
  if (['--help', '-h', 'help'].includes(task)) {
    console.log(USAGE);
  } else if (task === 'compare') {
    await compare(USAGE, rest);
  } else if (task === 'regex') {
    await regex(rest);
  } else if (task === 'truth') {
    await truth(USAGE, rest);
  } else if (task === 'random') {
    await random(USAGE, rest);
  } else if (task === 'edits') {
    await edits(USAGE, rest);
  } else {
    fail(USAGE);
  }
} else {
  regexWorker(workerData);
}
