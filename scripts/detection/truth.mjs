import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { inWorkers, isWorthSplitting } from './batches.mjs';
import { answersOneByOne, checkAnswers, summed } from './checking.mjs';
import { checkout, existingDirs, fail, loadEngine, OUT, readArgs, ROOT, shownPath } from './common.mjs';
import { SOURCES } from './sources.mjs';

const MAX_SHOWN = 20;
const WORKER = fileURLToPath(new URL('./truthWorker.mjs', import.meta.url));

async function checkLanguage(source, program, dirs, engine) {
  if (!source.filesIn) {
    return checkAnswers(source.answers(program, dirs), engine);
  }
  await source.prepare?.();
  const files = source.filesIn(dirs);
  if (!isWorthSplitting(files)) {
    return checkAnswers(answersOneByOne(source, files, engine), engine);
  }
  return summed((await inWorkers(WORKER, { sourceId: source.id, engineFile: engine.file }, files)).results);
}

export async function truth(usage, args) {
  const { values, positionals } = readArgs(usage, args, { dir: { type: 'string', multiple: true }, ref: { type: 'string' } });
  const unknown = positionals.filter((id) => !SOURCES.some((s) => s.id === id));
  if (unknown.length) {
    fail(`不能核對的語言：${unknown.join('、')}。可用：${SOURCES.map((s) => s.id).join('、')}`);
  }
  const dirs = values.dir && existingDirs(values.dir);
  const chosen = SOURCES.filter((s) => (positionals.length ? positionals.includes(s.id) : !(dirs && s.onlyOwnLibrary)));
  const refusing = dirs && chosen.find((s) => s.onlyOwnLibrary);
  if (refusing) {
    fail(`${refusing.onlyOwnLibrary}。`);
  }
  const engine = values.ref ? loadEngine(checkout(values.ref), 'detection-before') : loadEngine(ROOT, 'detection-after');
  const missingPrograms = [];
  let failed = false;
  let hasChecked = false;
  for (const source of chosen) {
    const program = source.find ? await source.find() : undefined;
    if (source.find && !program) {
      missingPrograms.push(`${source.label}（需要 ${source.needs}）`);
      continue;
    }
    const { files, functions, partial, problems, skipped: skippedFiles } = await checkLanguage(source, program, dirs ?? (await source.defaultDirs(program)), engine);
    if (!functions && !problems.length) {
      if (positionals.length || !dirs) {
        fail(`${source.label}：沒有找到可以核對的函式，請確認資料夾裡有這種語言的檔案。`);
      }
      continue;
    }
    hasChecked = true;
    console.log(`${source.label}：${files} 個檔案、${functions} 個函式，${problems.length ? `${problems.length} 個不一致` : '全部一致'}`);
    if (Object.keys(skippedFiles).length) {
      console.log(`  沒有核對的檔案：${Object.entries(skippedFiles).map(([reason, n]) => `${reason} ${n} 個`).join('、')}`);
    }
    if (partial) {
      console.log(`  解析器有些地方看不懂，只核對一部分 ${partial} 個檔案`);
    }
    for (const problem of problems.slice(0, MAX_SHOWN)) {
      console.log(`  ${problem}`);
    }
    if (problems.length > MAX_SHOWN) {
      const list = path.join(OUT, `truth-${source.id}.txt`);
      fs.writeFileSync(list, `${problems.join('\n')}\n`);
      console.log(`  另外還有 ${problems.length - MAX_SHOWN} 個，全部列在 ${shownPath(list)}`);
    }
    failed ||= problems.length > 0;
  }
  if (missingPrograms.length) {
    console.log(`這台電腦沒有，沒有核對：${missingPrograms.join('、')}`);
    failed ||= positionals.length > 0;
  }
  if (!hasChecked) {
    fail('沒有找到可以核對的函式，請確認資料夾裡有這些語言的檔案。');
  }
  process.exit(failed ? 2 : 0);
}
