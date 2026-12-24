import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { inWorkers } from './batches.mjs';
import { checkout, existingDirs, fail, filesUnder, latestTag, loadEngine, MAX_FILE_BYTES, OUT, readArgs, ROOT, shownPath } from './common.mjs';
import { DAMAGED_COPIES } from './compareFiles.mjs';

export const DEFAULT_DIRS = ['test', 'src', 'node_modules'];
const MAX_DIFFS_SHOWN = 12;
const WORKER = fileURLToPath(new URL('./compareWorker.mjs', import.meta.url));

function savedDiffs(diffs) {
  return diffs.map(({ diff, why = [], changed }, i) => {
    const saved = changed && path.join(OUT, `diff-${i}${changed.extension}`);
    if (saved) {
      fs.writeFileSync(saved, changed.text);
    }
    return [`  ${diff}${saved ? `，內容存在 ${shownPath(saved)}` : ''}`, ...why.map((line) => `      ${line}`)].join('\n');
  });
}

export async function compare(usage, args) {
  const { values, positionals } = readArgs(usage, args, { ref: { type: 'string' }, seconds: { type: 'string', default: '100' } });
  const ref = values.ref ?? latestTag();
  const seconds = Number(values.seconds);
  if (!(seconds > 0)) {
    fail('--seconds 要是大於 0 的數字。');
  }
  const dirs = existingDirs(positionals.length ? positionals : DEFAULT_DIRS.map((d) => path.join(ROOT, d)));
  const before = loadEngine(checkout(ref), 'detection-before');
  const after = loadEngine(ROOT, 'detection-after');
  const files = filesUnder(dirs, (file) => (before.languageForPath(file) || after.languageForPath(file)) && fs.statSync(file).size <= MAX_FILE_BYTES);
  const { results, isFinished } = await inWorkers(WORKER, { beforeFile: before.file, afterFile: after.file }, files, Date.now() + seconds * 1000);
  const compared = results.flat();
  const perLanguage = new Map();
  for (const { languageId } of compared) {
    perLanguage.set(languageId, (perLanguage.get(languageId) ?? 0) + 1);
  }

  const languages = [...perLanguage].sort((a, b) => b[1] - a[1]).map(([id, n]) => `${id} ${n}`);
  console.log(`和 ${ref} 比對了 ${compared.length} 個檔案，每個檔案 ${1 + DAMAGED_COPIES} 種內容（${languages.join('、')}）`);
  if (!isFinished) {
    console.log(`已到 ${seconds} 秒上限，後面的檔案沒有比對。要比完可以加大 --seconds，或指定較小的資料夾。`);
  }
  const diffs = savedDiffs(compared.filter(({ diff }) => diff));
  if (diffs.length) {
    const list = path.join(OUT, 'compare.txt');
    fs.writeFileSync(list, `${diffs.join('\n')}\n`);
    console.log(`${diffs.length} 個檔案的結果改變了：\n${diffs.slice(0, MAX_DIFFS_SHOWN).join('\n')}`);
    console.log(`請逐一確認是刻意的改進，不是改壞了。全部列在 ${shownPath(list)}`);
    process.exit(2);
  }
  console.log('結果完全相同。');
}
