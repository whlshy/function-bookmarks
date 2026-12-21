import { blank, escapeStep } from './common';

const MAX_NEST = 8;

export function maskTerraform(text: string): string {
  const out = text.split('');
  const n = text.length;

  const skipString = (start: number, level: number, doBlank: boolean): number => {
    const bodyStart = start + 1;
    let j = bodyStart;
    while (j < n && text[j] !== '\n') {
      const ch = text[j];
      if (ch === '\\') {
        j += escapeStep(text, j);
        continue;
      }
      if (ch === '"') {
        if (doBlank) {
          blank(out, text, bodyStart, j);
        }
        return j + 1;
      }
      if (ch === '$' || ch === '%') {
        if (text[j + 1] === ch && text[j + 2] === '{') {
          j += 3;
          continue;
        }
        if (level < MAX_NEST && text[j + 1] === '{') {
          j = skipInterpolation(j + 2, level + 1);
          continue;
        }
      }
      j++;
    }
    if (doBlank) {
      blank(out, text, bodyStart, Math.min(j, n));
    }
    return Math.min(j, n);
  };

  const skipInterpolation = (start: number, level: number): number => {
    let j = start;
    let depth = 1;
    while (j < n) {
      const c = text[j];
      const nx = text[j + 1];
      if (c === '/' && nx === '*') {
        const end = text.indexOf('*/', j + 2);
        j = end === -1 ? n : end + 2;
        continue;
      }
      if (c === '#' || (c === '/' && nx === '/')) {
        const end = text.indexOf('\n', j);
        j = end === -1 ? n : end;
        continue;
      }
      if (c === '"') {
        j = skipString(j, level, false);
        continue;
      }
      if (c === '{') {
        depth++;
      } else if (c === '}') {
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
    const next = text[i + 1];

    if (ch === '#' || (ch === '/' && next === '/')) {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(out, text, i, stop);
      i = stop;
      continue;
    }

    if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      blank(out, text, i, stop);
      i = stop;
      continue;
    }

    if (ch === '<' && next === '<') {
      const m = /^<<(-?)([A-Za-z_][\w-]*)[ \t]*\r?\n/.exec(text.slice(i, i + 100));
      if (m) {
        const indented = m[1] === '-';
        const word = m[2];
        const bodyStart = i + m[0].length;
        let pos = bodyStart;
        while (pos < n) {
          const nl = text.indexOf('\n', pos);
          const lEnd = nl === -1 ? n : nl;
          const lcEnd = lEnd > pos && text[lEnd - 1] === '\r' ? lEnd - 1 : lEnd;
          const raw = text.slice(pos, lcEnd);
          blank(out, text, pos, lcEnd);
          pos = lEnd + 1;
          const candidate = indented ? raw.trimStart() : raw;
          if (candidate === word) {
            break;
          }
        }
        i = Math.min(pos, n);
        continue;
      }
    }

    if (ch === '"') {
      i = skipString(i, 0, true);
      continue;
    }

    i++;
  }

  return out.join('');
}
