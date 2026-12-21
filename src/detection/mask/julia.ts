import { blank, escapeStep } from './common';

const MAX_NEST = 8;
const CHAR_RE = /^'(?:\\(?:u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8}|x[0-9A-Fa-f]{1,2}|[0-7]{1,3}|.)|[^\\'\r\n])'/;
const TRANSPOSE_PREV = /[\w!\])}'\u0080-\uFFFF]/;

export function maskJulia(text: string): string {
  const out = text.split('');
  const n = text.length;

  const maybeBlank = (from: number, to: number, doBlank: boolean) => {
    if (doBlank) {
      blank(out, text, from, to);
    }
  };

  const hasStringPrefix = (start: number): boolean => start > 0 && /[\w!\u0080-\uFFFF]/.test(text[start - 1]);

  const skipBlockComment = (start: number, doBlank: boolean): number => {
    let j = start + 2;
    let depth = 1;
    while (j < n && depth > 0) {
      if (text[j] === '#' && text[j + 1] === '=') {
        depth++;
        j += 2;
      } else if (text[j] === '=' && text[j + 1] === '#') {
        depth--;
        j += 2;
      } else {
        j++;
      }
    }
    maybeBlank(start, j, doBlank);
    return j;
  };

  const skipDelim = (start: number, delim: string, allowInterp: boolean, level: number, doBlank: boolean): number => {
    const bodyStart = start + delim.length;
    let j = bodyStart;
    while (j < n) {
      if (text[j] === '\\') {
        j += escapeStep(text, j);
        continue;
      }
      if (allowInterp && level < MAX_NEST && text[j] === '$' && text[j + 1] === '(') {
        j = skipInterp(j + 2, level + 1);
        continue;
      }
      if (text.startsWith(delim, j)) {
        maybeBlank(bodyStart, j, doBlank);
        return j + delim.length;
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
      if (c === '#' && text[j + 1] === '=') {
        j = skipBlockComment(j, false);
        continue;
      }
      if (c === '#') {
        const end = text.indexOf('\n', j);
        j = end === -1 ? n : end;
        continue;
      }
      if (c === '"') {
        const triple = text.startsWith('"""', j);
        j = skipDelim(j, triple ? '"""' : '"', !hasStringPrefix(j), level, false);
        continue;
      }
      if (c === '`') {
        const triple = text.startsWith('```', j);
        j = skipDelim(j, triple ? '```' : '`', true, level, false);
        continue;
      }
      if (c === "'" && !(j > 0 && TRANSPOSE_PREV.test(text[j - 1]))) {
        const m = CHAR_RE.exec(text.slice(j, j + 16));
        if (m) {
          j += m[0].length;
          continue;
        }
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
    if (ch === '#' && text[i + 1] === '=') {
      i = skipBlockComment(i, true);
      continue;
    }
    if (ch === '#') {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(out, text, i, stop);
      i = stop;
      continue;
    }
    if (ch === '"') {
      const triple = text.startsWith('"""', i);
      i = skipDelim(i, triple ? '"""' : '"', !hasStringPrefix(i), 0, true);
      continue;
    }
    if (ch === '`') {
      const triple = text.startsWith('```', i);
      i = skipDelim(i, triple ? '```' : '`', true, 0, true);
      continue;
    }
    if (ch === "'" && !(i > 0 && TRANSPOSE_PREV.test(text[i - 1]))) {
      const m = CHAR_RE.exec(text.slice(i, i + 16));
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
