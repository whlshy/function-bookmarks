import { blank, blankComment, escapeStep } from './common';
import { isNameChar } from '../names';

const MAX_NEST = 8;
const CHAR_RE = /^'(?:\\(?:u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|x[0-9A-Fa-f]{2}|[0-9]{3}|.)|[^\\'\r\n])'/;

function opensComment(text: string, pos: number): boolean {
  return text[pos] === '(' && text[pos + 1] === '*' && text[pos + 2] !== ')';
}

function commentEnd(text: string, start: number): number {
  let j = start + 2;
  let depth = 1;
  while (j < text.length && depth > 0) {
    if (text.startsWith('(*)', j)) {
      j += 3;
    } else if (opensComment(text, j)) {
      depth++;
      j += 2;
    } else if (text[j] === '*' && text[j + 1] === ')') {
      depth--;
      j += 2;
    } else {
      j++;
    }
  }
  return j;
}

export function maskFsharp(text: string): string {
  const out = text.split('');
  const n = text.length;

  const maybeBlank = (from: number, to: number, doBlank: boolean) => {
    if (doBlank) {
      blank(out, text, from, to);
    }
  };

  const skipBlockComment = (start: number, doBlank: boolean): number => {
    const end = commentEnd(text, start);
    if (doBlank) {
      blankComment(out, text, start, end);
    }
    return end;
  };

  const skipTriple = (start: number, interp: boolean, level: number, doBlank: boolean): number => {
    const bodyStart = start + 3;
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
      if (text.startsWith('"""', j)) {
        maybeBlank(bodyStart, j, doBlank);
        return j + 3;
      }
      j++;
    }
    maybeBlank(bodyStart, n, doBlank);
    return n;
  };

  const skipVerbatim = (quotePos: number, interp: boolean, level: number, doBlank: boolean): number => {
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

  const skipQuoted = (quotePos: number, interp: boolean, level: number, doBlank: boolean): number => {
    const bodyStart = quotePos + 1;
    let j = bodyStart;
    while (j < n) {
      if (text[j] === '\\') {
        j += escapeStep(text, j);
        continue;
      }
      if (interp && level < MAX_NEST && text[j] === '{') {
        if (text[j + 1] === '{') {
          j += 2;
          continue;
        }
        j = skipInterp(j + 1, level + 1);
        continue;
      }
      if (text[j] === '"') {
        maybeBlank(bodyStart, j, doBlank);
        return j + 1;
      }
      j++;
    }
    maybeBlank(bodyStart, n, doBlank);
    return n;
  };

  const tryString = (pos: number, level: number, doBlank: boolean): number | undefined => {
    const ch = text[pos];
    if (ch === '$') {
      let d = pos;
      while (text[d] === '$') {
        d++;
      }
      const singleDollar = d - pos === 1;
      if (text[d] === '@' && text[d + 1] === '"') {
        return skipVerbatim(d + 1, singleDollar, level, doBlank);
      }
      if (text.startsWith('"""', d)) {
        return skipTriple(d, singleDollar, level, doBlank);
      }
      if (text[d] === '"') {
        return skipQuoted(d, singleDollar, level, doBlank);
      }
      return undefined;
    }
    if (ch === '@') {
      if (text[pos + 1] === '$' && text[pos + 2] === '"') {
        return skipVerbatim(pos + 2, true, level, doBlank);
      }
      if (text[pos + 1] === '"') {
        return skipVerbatim(pos + 1, false, level, doBlank);
      }
      return undefined;
    }
    if (ch === '"') {
      if (text.startsWith('"""', pos)) {
        return skipTriple(pos, false, level, doBlank);
      }
      return skipQuoted(pos, false, level, doBlank);
    }
    return undefined;
  };

  const skipInterp = (start: number, level: number): number => {
    let j = start;
    let depth = 1;
    while (j < n) {
      const c = text[j];
      if (c === '/' && text[j + 1] === '/') {
        const end = text.indexOf('\n', j);
        j = end === -1 ? n : end;
        continue;
      }
      if (opensComment(text, j)) {
        j = skipBlockComment(j, false);
        continue;
      }
      const afterStr = tryString(j, level, false);
      if (afterStr !== undefined) {
        j = afterStr;
        continue;
      }
      if (c === "'" && !isNameChar(text[j - 1]) && text[j - 1] !== "'") {
        const m = CHAR_RE.exec(text.slice(j, j + 14));
        if (m) {
          j += m[0].length;
          continue;
        }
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
    if (ch === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(out, text, i, stop);
      i = stop;
      continue;
    }
    if (opensComment(text, i)) {
      i = skipBlockComment(i, true);
      continue;
    }
    if (ch === '`') {
      const quoted = /^``[^`\r\n]+``/.exec(text.slice(i, i + 400));
      if (quoted) {
        i += quoted[0].length;
        continue;
      }
    }
    const afterStr = tryString(i, 0, true);
    if (afterStr !== undefined) {
      i = afterStr;
      continue;
    }
    if (ch === "'" && !isNameChar(text[i - 1]) && text[i - 1] !== "'") {
      const m = CHAR_RE.exec(text.slice(i, i + 14));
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
