import { blank } from './common';

const FIXED_COL1 = new Set(['c', 'C', '*', '!', 'd', 'D']);

export function maskFortran(text: string, fixed: boolean): string {
  const out = text.split('');
  const n = text.length;
  let i = 0;
  let col = 0;

  while (i < n) {
    const ch = text[i];
    if (ch === '\n') {
      col = 0;
      i++;
      continue;
    }
    if (fixed && col === 0 && FIXED_COL1.has(ch)) {
      const le = text.indexOf('\n', i);
      const stop = le === -1 ? n : le;
      blank(out, text, i, stop);
      i = stop;
      col = 0;
      continue;
    }
    if (ch === '!' && !(fixed && col === 5)) {
      const le = text.indexOf('\n', i);
      const stop = le === -1 ? n : le;
      blank(out, text, i, stop);
      i = stop;
      col = 0;
      continue;
    }
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '\n') {
        if (text[j] === ch) {
          if (text[j + 1] === ch) {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      blank(out, text, i + 1, Math.min(j, n));
      const next = j < n && text[j] === ch ? j + 1 : Math.min(j, n);
      col += next - i;
      i = next;
      continue;
    }
    col++;
    i++;
  }
  return out.join('');
}
