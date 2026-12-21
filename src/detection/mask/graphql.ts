import { blank, escapeStep } from './common';

export function maskGraphql(text: string): string {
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
    if (ch === '"' && text[i + 1] === '"' && text[i + 2] === '"') {
      let j = i + 3;
      let close = -1;
      while (j < n) {
        if (text[j] === '\\' && text.startsWith('"""', j + 1)) {
          j += 4;
          continue;
        }
        if (text.startsWith('"""', j)) {
          close = j;
          break;
        }
        j++;
      }
      blank(out, text, i + 3, close === -1 ? n : close);
      i = close === -1 ? n : close + 3;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"' && text[j] !== '\n') {
        j += escapeStep(text, j);
      }
      blank(out, text, i + 1, Math.min(j, n));
      i = j < n && text[j] === '"' ? j + 1 : Math.min(j, n);
      continue;
    }
    i++;
  }
  return out.join('');
}
