import { blank } from './common';

const MAX_NEST = 8;

export function maskVb(text: string): string {
  const out = text.split('');
  const n = text.length;

  const maybeBlank = (from: number, to: number, doBlank: boolean) => {
    if (doBlank) {
      blank(out, text, from, to);
    }
  };

  const skipString = (quotePos: number, interp: boolean, level: number, doBlank: boolean): number => {
    const bodyStart = quotePos + 1;
    let j = bodyStart;
    while (j < n) {
      if (interp && level < MAX_NEST && text[j] === '{') {
        if (text[j + 1] === '{') {
          j += 2;
          continue;
        }
        j = skipInterp(j + 1, level + 1);
        continue;
      }
      if (text[j] === '"') {
        if (text[j + 1] === '"') {
          j += 2;
          continue;
        }
        maybeBlank(bodyStart, j, doBlank);
        return j + 1;
      }
      j++;
    }
    maybeBlank(bodyStart, n, doBlank);
    return n;
  };

  const skipInterp = (start: number, level: number): number => {
    let j = start;
    let depth = 1;
    while (j < n) {
      const c = text[j];
      if (c === '$' && text[j + 1] === '"') {
        j = skipString(j + 1, true, level, false);
        continue;
      }
      if (c === '"') {
        j = skipString(j, false, level, false);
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
  let stmtStart = true;

  while (i < n) {
    const ch = text[i];
    if (ch === '\n' || ch === ':') {
      stmtStart = true;
      i++;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
      continue;
    }
    if (ch === "'") {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(out, text, i, stop);
      i = stop;
      stmtStart = false;
      continue;
    }
    if (stmtStart && (ch === 'R' || ch === 'r') && /^rem(?:[ \t\r\n]|$)/i.test(text.slice(i, i + 4))) {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(out, text, i, stop);
      i = stop;
      stmtStart = false;
      continue;
    }
    if (ch === '$' && text[i + 1] === '"') {
      i = skipString(i + 1, true, 0, true);
      stmtStart = false;
      continue;
    }
    if (ch === '"') {
      i = skipString(i, false, 0, true);
      stmtStart = false;
      continue;
    }
    stmtStart = false;
    i++;
  }
  return out.join('');
}
