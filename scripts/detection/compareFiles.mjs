import * as fs from 'fs';
import * as path from 'path';
import { shownPath } from './common.mjs';

export const DAMAGED_COPIES = 3;
const SEED = 20261222;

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

function symbolsIn({ detectSymbols, BUILTIN_RULES }, text, languageId) {
  return detectSymbols(text, languageId, BUILTIN_RULES).symbols;
}

export function compareFile(file, seed, before, after) {
  const text = fs.readFileSync(file, 'utf8');
  const [was, now] = [before.languageForPath(file, text), after.languageForPath(file, text)];
  if (was !== now) {
    return { languageId: now ?? was, diff: `${shownPath(file)}：語言 ${was ?? '不支援'} → ${now ?? '不支援'}` };
  }
  if (!now) {
    return undefined;
  }
  const random = randomFrom(SEED + seed);
  const texts = [text, ...Array.from({ length: DAMAGED_COPIES }, () => damaged(text, random))];
  const outline = (engine, t) => JSON.stringify(shape(symbolsIn(engine, t, now)));
  const changed = texts.findIndex((t) => outline(before, t) !== outline(after, t));
  if (changed < 0) {
    return { languageId: now };
  }
  const why = explain(symbolsIn(before, texts[changed], now), symbolsIn(after, texts[changed], now));
  return {
    languageId: now,
    diff: `${shownPath(file)}（${now}）${changed ? '，刪掉幾行後' : ''}結果不同`,
    why,
    changed: { text: texts[changed], extension: path.extname(file) },
  };
}
