import { blank, escapeStep } from './common';

const SYMBOL = /[!#$%&*+./<=>?@\\^|~:-]/;

export function maskHaskell(text: string): string {
  const out = text.split('');
  const n = text.length;
  let i = 0;
  while (i < n) {
    const ch = text[i];
    if (ch === '{' && text[i + 1] === '-') {
      let j = i + 2;
      let depth = 1;
      while (j < n && depth > 0) {
        if (text[j] === '{' && text[j + 1] === '-') {
          depth++;
          j += 2;
        } else if (text[j] === '-' && text[j + 1] === '}') {
          depth--;
          j += 2;
        } else {
          j++;
        }
      }
      blank(out, text, i, j);
      i = j;
      continue;
    }
    if (ch === '-' && text[i + 1] === '-' && !(i > 0 && SYMBOL.test(text[i - 1]))) {
      let j = i + 2;
      while (text[j] === '-') {
        j++;
      }
      if (j >= n || !SYMBOL.test(text[j])) {
        const end = text.indexOf('\n', i);
        const stop = end === -1 ? n : end;
        blank(out, text, i, stop);
        i = stop;
        continue;
      }
      i = j;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') {
        j += escapeStep(text, j);
      }
      blank(out, text, i + 1, Math.min(j, n));
      i = Math.min(j + 1, n);
      continue;
    }
    if (ch === '\'' && !(i > 0 && /[\w']/.test(text[i - 1]))) {
      const m = /^'(?:\\[^'\n]{1,8}|[^\\'\n])'/.exec(text.slice(i, i + 12));
      if (m) {
        blank(out, text, i + 1, i + m[0].length - 1);
        i += m[0].length;
        continue;
      }
    }
    i++;
  }
  return out.join('');
}
