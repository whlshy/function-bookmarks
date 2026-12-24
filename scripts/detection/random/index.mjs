import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { inWorkers } from '../batches.mjs';
import { checkout, fail, loadEngine, OUT, readArgs, ROOT, shownPath, wholeNumber } from '../common.mjs';
import { SOURCES } from '../sources.mjs';
import { GRAMMARS } from './grammars/index.mjs';

export const DEFAULT_COUNT = 1000;
const MAX_SHRUNK = 8;
const MAX_UNEXPECTED = 0.05;
const WORKER = fileURLToPath(new URL('./worker.mjs', import.meta.url));

async function availableSources(chosen) {
  const programs = {};
  const missing = [];
  for (const source of chosen) {
    programs[source.id] = source.find ? await source.find() : undefined;
    if (source.find && !programs[source.id]) {
      missing.push(source);
    }
    await source.prepare?.();
  }
  return { programs, missing, usable: chosen.filter((source) => !missing.includes(source)) };
}

function described({ layout, text, problems }, saved) {
  const notes = [...(layout.newline === '\n' ? [] : ['換行是 CRLF']), ...(layout.indent === 'nested' ? [] : [layout.indent === 'none' ? '沒有縮排' : '一半沒有縮排']), ...(layout.endsWithNewline ? [] : ['結尾沒有換行'])];
  return [
    ...problems.map(({ line, what }) => `  ${line === undefined ? '' : `第 ${line + 1} 行：`}${what}`),
    `  縮小後的例子${notes.length ? `（${notes.join('、')}）` : ''}，原本的內容存在 ${shownPath(saved)}：`,
    ...text.trimEnd().split(/\r?\n/).map((line) => `    | ${line}`),
  ].join('\n');
}

function shownExamples(examples, seed) {
  const seen = new Set();
  for (const example of examples) {
    if (seen.has(example.outline)) {
      continue;
    }
    seen.add(example.outline);
    const { id, extension } = GRAMMARS[example.at];
    const saved = path.join(OUT, `random-${id}-${seed}-${example.number}${extension}`);
    fs.writeFileSync(saved, example.original);
    console.log(described(example, saved));
  }
}

export async function random(usage, args) {
  const { values, positionals } = readArgs(usage, args, { count: { type: 'string', default: String(DEFAULT_COUNT) }, seed: { type: 'string' }, ref: { type: 'string' } });
  const known = SOURCES.filter(({ id }) => GRAMMARS.some((grammar) => grammar.id === id));
  const unknown = positionals.filter((id) => !known.some((source) => source.id === id));
  if (unknown.length) {
    fail(`不能隨機產生的語言：${unknown.join('、')}。可用：${known.map(({ id }) => id).join('、')}`);
  }
  const count = wholeNumber('count', values.count, 1);
  const seed = values.seed === undefined ? Date.now() % 1_000_000 : wholeNumber('seed', values.seed, 0);
  const engine = values.ref ? loadEngine(checkout(values.ref), 'detection-before') : loadEngine(ROOT, 'detection-after');
  const { programs, missing, usable } = await availableSources(known.filter(({ id }) => !positionals.length || positionals.includes(id)));
  const workerData = { programs, seed, engineFile: engine.file };
  const places = GRAMMARS.flatMap(({ id }, at) => (usable.some((source) => source.id === id) ? [at] : []));
  const items = places.flatMap((at) => Array.from({ length: count }, (_, number) => ({ at, number })));
  const results = (await inWorkers(WORKER, workerData, items)).results.flat();
  const wrong = places.flatMap((at) => results.filter((result) => result.at === at && result.problems.length).slice(0, MAX_SHRUNK));
  const examples = (await inWorkers(WORKER, { ...workerData, isShrinking: true }, wrong, Infinity, 1)).results.flat();

  console.log(`種子 ${seed}，每種寫法各 ${count} 個。要重現同樣的結果請加上 --seed ${seed}${count === DEFAULT_COUNT ? '' : ` --count ${count}`}${values.ref ? ` --ref ${values.ref}` : ''}`);
  let failed = false;
  for (const { id, label } of usable) {
    const own = results.filter(({ at }) => GRAMMARS[at].id === id);
    const unread = own.filter(({ isUnread }) => isUnread).length;
    const partial = own.filter(({ isPartial }) => isPartial).length;
    const judged = own.filter(({ wasJudged }) => wasJudged);
    const unexpected = judged.filter(({ isUnread, isPartial, allowsUnread }) => !allowsUnread && (isUnread || isPartial)).length;
    const bad = own.filter(({ problems }) => problems.length).length;
    const functions = own.reduce((sum, result) => sum + result.functions, 0);
    console.log(`${label}：${own.length - unread} 個程式、${functions} 個函式，${bad ? `${bad} 個程式不一致` : '全部一致'}${partial ? `（其中 ${partial} 個解析器只看懂一部分）` : ''}${unread ? `（另外 ${unread} 個看不懂，沒有核對）` : ''}`);
    shownExamples(examples.filter(({ at }) => GRAMMARS[at].id === id), seed);
    if (unexpected > judged.length * MAX_UNEXPECTED) {
      console.log(`  檢查過語法的 ${judged.length} 個程式裡，有 ${unexpected} 個解析器看不懂，請檢查文法樣板寫的是不是合法的程式；解析器本來就不支援的寫法請標上 isUnread。`);
    }
    failed ||= bad > 0 || unexpected > judged.length * MAX_UNEXPECTED;
  }
  if (missing.length) {
    console.log(`這台電腦沒有，沒有核對：${missing.map(({ label, needs }) => `${label}（需要 ${needs}）`).join('、')}`);
    failed ||= positionals.length > 0;
  }
  process.exit(failed ? 2 : 0);
}
