// 從 CHANGELOG.md 取出某一版的段落，給 GitHub Release 當說明。
//   node scripts/release-notes.mjs 0.13.0 [輸出檔]
// 找不到這一版的段落（或段落是空的）時以代碼 1 結束，讓發布流程在上架前就停下來。

import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [version, outFile] = process.argv.slice(2);
if (!version) {
  console.error('用法：node scripts/release-notes.mjs <版本> [輸出檔]');
  process.exit(1);
}

// CHANGELOG_FILE 只給測試用
const lines = fs.readFileSync(process.env.CHANGELOG_FILE || path.join(ROOT, 'CHANGELOG.md'), 'utf8').split(/\r?\n/);
// 段落標題的格式：## 0.13.0 (2026-11-29) — 說明；程式碼區塊（``` 或 ~~~）裡的 ## 不算標題
let fence;
const headingAt = lines.map((l) => {
  const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(l);
  if (m) {
    if (!fence) {
      fence = m[1];
    } else if (m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) {
      // 結束的圍欄後面只能有空白；```ts 這種是區塊裡的文字
      fence = undefined;
    }
    return false;
  }
  return !fence && /^## /.test(l);
});
const isHeading = (_l, i) => headingAt[i];
const start = lines.findIndex((l, i) => isHeading(l, i) && l.slice(3).split(/[\s(]/)[0] === version);
if (start < 0) {
  console.error(`CHANGELOG.md 沒有 ${version} 的段落（標題要是「## ${version} (日期) — 說明」）`);
  process.exit(1);
}
const next = lines.findIndex((l, i) => i > start && isHeading(l, i));
const body = lines.slice(start + 1, next < 0 ? undefined : next).join('\n').trim();
if (!body) {
  console.error(`CHANGELOG.md 的 ${version} 段落是空的`);
  process.exit(1);
}

const notes = `${lines[start]}\n\n${body}\n`;
if (outFile) {
  fs.writeFileSync(outFile, notes);
} else {
  process.stdout.write(notes);
}
