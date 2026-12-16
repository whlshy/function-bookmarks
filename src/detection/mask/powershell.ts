import { blank } from './common';

const MAX_NEST = 8;

export function maskPowerShell(text: string): string {
  const out = text.split('');
  const n = text.length;

  const skipQuoted = (start: number, q: string, level = 0): number => {
    let j = start;
    while (j < n) {
      const c = text[j];
      if (q === '"' && c === '`') {
        j += 2;
        continue;
      }
      if (q === '"' && level < MAX_NEST && c === '$' && text[j + 1] === '(') {
        j = skipSubexpression(j + 2, level + 1);
        continue;
      }
      if (c === q) {
        if (text[j + 1] === q) {
          j += 2;
          continue;
        }
        blank(out, text, start, j);
        return j + 1;
      }
      j++;
    }
    blank(out, text, start, n);
    return n;
  };

  const skipSubexpression = (start: number, level: number): number => {
    let j = start;
    let depth = 1;
    while (j < n) {
      const c = text[j];
      if (c === '"' || c === '\'') {
        j = skipQuoted(j + 1, c, level);
        continue;
      }
      if (c === '(') {
        depth++;
      } else if (c === ')') {
        depth--;
        if (depth === 0) {
          return j + 1;
        }
      }
      j++;
    }
    return n;
  };

  let i = 0;
  while (i < n) {
    const ch = text[i];
    const prev = i > 0 ? text[i - 1] : '\n';
    if (ch === '<' && text[i + 1] === '#') {
      const close = text.indexOf('#>', i + 2);
      const stop = close === -1 ? n : close + 2;
      blank(out, text, i, stop);
      i = stop;
      continue;
    }
    if (ch === '#' && /[\s;|(){}]/.test(prev)) {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(out, text, i, stop);
      i = stop;
      continue;
    }
    if (ch === '@' && (text[i + 1] === '"' || text[i + 1] === '\'') && /^@["'][ \t]*\r?\n/.test(text.slice(i, i + 8))) {
      const q = text[i + 1];
      const m = new RegExp(`^${q}@`, 'm').exec(text.slice(i + 2));
      const close = m ? i + 2 + m.index : n;
      blank(out, text, i + 2, close);
      i = close === n ? n : close + 2;
      continue;
    }
    if (ch === '`') {
      i += 2;
      continue;
    }
    if (ch === '"' || ch === '\'') {
      i = skipQuoted(i + 1, ch);
      continue;
    }
    i++;
  }
  return out.join('');
}
