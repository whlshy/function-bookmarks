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
        let start = i;
        while (start > 0 && i - start < 2 && /[rRbBuUfFtT]/.test(text[start - 1])) {
          start--;
        }
        if (start > 0 && /\w/.test(text[start - 1])) {
          start = i;
        }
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
        const stop = close === -1 ? n : close + 3;
        const atColumn0 = start === 0 || text[start - 1] === '\n';
        const indentOf = (pos: number) => {
          const ls = text.lastIndexOf('\n', pos - 1) + 1;
          return /^[ \t]*/.exec(text.slice(ls, pos))![0].length;
        };
        const closeLineStart = close === -1 ? -1 : text.lastIndexOf('\n', close - 1) + 1;
        const closeIndented = close !== -1 && /^[ \t]+$/.test(text.slice(closeLineStart, close));
        const keepClose = !atColumn0 && closeIndented && close - closeLineStart >= indentOf(start);
        blank(out, text, atColumn0 ? start : i + 3, keepClose ? close : stop);
        i = stop;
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
