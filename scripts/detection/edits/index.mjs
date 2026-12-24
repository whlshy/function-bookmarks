import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { inWorkers } from '../batches.mjs';
import { checkout, fail, latestTag, loadEngine, OUT, readArgs, ROOT, shownPath, wholeNumber } from '../common.mjs';
import { seeded } from '../random/seeded.mjs';
import { SOURCES } from '../sources.mjs';

export const DEFAULT_FILES = 400;
const MAX_FILE_LENGTH = 60_000;
const MAX_SHOWN = 5;
const WORKER = fileURLToPath(new URL('./worker.mjs', import.meta.url));

async function filesOf(source) {
  const program = source.find ? await source.find() : undefined;
  if (source.find && !program) {
    return undefined;
  }
  return source.sampleFiles ? source.sampleFiles(program) : source.filesIn(await source.defaultDirs());
}

function isShort(file) {
  try {
    return fs.statSync(file).size <= MAX_FILE_LENGTH;
  } catch {
    return false;
  }
}

export function chosenFrom(files, count, seed) {
  const random = seeded(seed);
  const left = [...files].sort().filter(isShort);
  return Array.from({ length: Math.min(count, left.length) }, () => left.splice(random.below(left.length), 1)[0]);
}

function report({ id, label }, results, ref) {
  const total = (key) => results.reduce((sum, result) => sum + result[key], 0);
  const worse = results.flatMap((result) => result.worse).sort((a, b) => b.count - a.count);
  console.log(`${label}：${total('functions')} 個沒有被改到的函式，${ref} 弄錯 ${total('wrongBefore')} 個，現在弄錯 ${total('wrongAfter')} 個${worse.length ? `；有 ${worse.length} 次比以前差` : ''}`);
  for (const [i, { count, where, names, text, extension }] of worse.slice(0, MAX_SHOWN).entries()) {
    const saved = path.join(OUT, `edit-${id}-${i}${extension}`);
    fs.writeFileSync(saved, text);
    console.log(`  ${where}，${names.join('、')}${count > names.length ? ` 等 ${count} 個` : ''}變成錯的。內容存在 ${shownPath(saved)}`);
  }
  return worse.length > 0;
}

export async function edits(usage, args) {
  const { values, positionals } = readArgs(usage, args, { files: { type: 'string', default: String(DEFAULT_FILES) }, seed: { type: 'string' }, ref: { type: 'string' } });
  const unknown = positionals.filter((id) => !SOURCES.some((source) => source.id === id));
  if (unknown.length) {
    fail(`沒有範例檔案的語言：${unknown.join('、')}。可用：${SOURCES.map(({ id }) => id).join('、')}`);
  }
  const count = wholeNumber('files', values.files, 1);
  const seed = values.seed === undefined ? Date.now() % 1_000_000 : wholeNumber('seed', values.seed, 0);
  const ref = values.ref ?? latestTag();
  const before = loadEngine(checkout(ref), 'detection-before');
  const after = loadEngine(ROOT, 'detection-after');
  const missing = [];
  const items = [];
  const chosen = SOURCES.filter(({ id }) => !positionals.length || positionals.includes(id));
  for (const source of chosen) {
    const files = await filesOf(source);
    if (!files) {
      missing.push(`${source.label}（需要 ${source.needs}）`);
    }
    items.push(...chosenFrom(files ?? [], count, seed).map((file) => ({ id: source.id, file })));
  }
  const results = (await inWorkers(WORKER, { beforeFile: before.file, afterFile: after.file, seed }, items)).results.flat();
  console.log(`種子 ${seed}，每種語言最多 ${count} 個檔案。要重現同樣的結果請加上 --seed ${seed}${count === DEFAULT_FILES ? '' : ` --files ${count}`}${values.ref ? ` --ref ${values.ref}` : ''}`);
  const isWorse = chosen.filter((source) => items.some(({ id }) => id === source.id)).map((source) => report(source, results.filter(({ id }) => id === source.id), ref));
  if (missing.length) {
    console.log(`這台電腦沒有，沒有檢查：${missing.join('、')}`);
  }
  if (isWorse.includes(true)) {
    console.log('請逐一確認：是改壞了，還是那段內容本來就分不出來。');
  }
  process.exit(isWorse.includes(true) || (missing.length && positionals.length) ? 2 : 0);
}
