import { blank, escapeStep } from './common';

export function maskPython(text: string): string {
  const out = text.split('');
  const n = text.length;
  let i = 0;
  while (i < n) {
    const ch = text[i];
    if (ch === '#') {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(out, text, i, stop);
      i = stop;
      continue;
    }
    if (ch === '\'' || ch === '"') {
      const triple = text.startsWith(ch.repeat(3), i);
      if (triple) {
        const delim = ch.repeat(3);
        let j = i + 3;
        let close = -1;
        while (j < n) {
          if (text[j] === '\\') {
            j += escapeStep(text, j);
            continue;
          }
          if (text.startsWith(delim, j)) {
            close = j;
            break;
          }
          j++;
        }
        blank(out, text, i + 3, close === -1 ? n : close);
        i = close === -1 ? n : close + 3;
        continue;
      }
      let j = i + 1;
      while (j < n && text[j] !== ch && text[j] !== '\n') {
        j += escapeStep(text, j);
      }
      blank(out, text, i + 1, Math.min(j, n));
      i = j + 1;
      continue;
    }
    i++;
  }
  return out.join('');
}
