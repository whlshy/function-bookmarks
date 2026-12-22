import { blank, blankComment } from './common';
import { allLetters, isNameChar } from '../names';

const DOLLAR_QUOTE_RE = allLetters(/^\$([A-Za-z_]\w*)?\$/);

export function maskSql(text: string): string {
  const out = text.split('');
  const n = text.length;
  const dollarQuotes = !/^[ \t]*DELIMITER[ \t]/im.test(text);
  let i = 0;
  while (i < n) {
    const ch = text[i];
    if (ch === '-' && text[i + 1] === '-') {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(out, text, i, stop);
      i = stop;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      blankComment(out, text, i, stop);
      i = stop;
      continue;
    }
    if (ch === '\'') {
      let j = i + 1;
      while (j < n) {
        if (text[j] === '\'') {
          if (text[j + 1] === '\'') {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      blank(out, text, i + 1, Math.min(j, n));
      i = Math.min(j + 1, n);
      continue;
    }
    if (dollarQuotes && ch === '$' && !isNameChar(text[i - 1]) && text[i - 1] !== '$') {
      const open = DOLLAR_QUOTE_RE.exec(text.slice(i, i + 64));
      if (open) {
        const close = text.indexOf(open[0], i + open[0].length);
        const stop = close === -1 ? n : close;
        blank(out, text, i + open[0].length, stop);
        i = close === -1 ? n : close + open[0].length;
        continue;
      }
    }
    i++;
  }
  return out.join('');
}
