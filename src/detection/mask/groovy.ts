import { blank, blankComment, escapeStep } from './common';
import { allLetters, isNameChar } from '../names';

const MAX_NEST = 8;
const LAST_WORD_RE = allLetters(/([A-Za-z_$][\w$]*)$/);

const SLASHY_KEYWORDS = new Set(['return', 'case', 'else', 'do', 'in', 'assert', 'throw', 'yield']);

function slashyCanStart(text: string, index: number): boolean {
  let j = index - 1;
  while (j >= 0 && (text[j] === ' ' || text[j] === '\t')) {
    j--;
  }
  if (j < 0 || text[j] === '\n') {
    return true;
  }
  if ('(,=:[!&|?{};+-*%<>~^'.includes(text[j])) {
    return true;
  }
  const word = LAST_WORD_RE.exec(text.slice(Math.max(0, j - 10), j + 1));
  return !!word && SLASHY_KEYWORDS.has(word[1]);
}

export function maskGroovy(text: string): string {
  const out = text.split('');
  const n = text.length;

  const maybeBlank = (from: number, to: number, doBlank: boolean) => {
    if (doBlank) {
      blank(out, text, from, to);
    }
  };

  const skipTripleSingle = (start: number, doBlank: boolean): number => {
    const bodyStart = start + 3;
    let j = bodyStart;
    while (j < n) {
      if (text[j] === '\\') {
        j += escapeStep(text, j);
        continue;
      }
      if (text.startsWith("'''", j)) {
        maybeBlank(bodyStart, j, doBlank);
        return j + 3;
      }
      j++;
    }
    maybeBlank(bodyStart, n, doBlank);
    return n;
  };

  const skipSingle = (start: number, doBlank: boolean): number => {
    const bodyStart = start + 1;
    let j = bodyStart;
    while (j < n && text[j] !== "'" && text[j] !== '\n') {
      j += escapeStep(text, j);
    }
    maybeBlank(bodyStart, Math.min(j, n), doBlank);
    return j < n && text[j] === "'" ? j + 1 : Math.min(j, n);
  };

  const skipDouble = (start: number, triple: boolean, level: number, doBlank: boolean): number => {
    const closer = triple ? '"""' : '"';
    const bodyStart = start + closer.length;
    let j = bodyStart;
    while (j < n) {
      if (!triple && text[j] === '\n') {
        break;
      }
      if (text[j] === '\\') {
        j += escapeStep(text, j);
        continue;
      }
      if (level < MAX_NEST && text[j] === '$' && text[j + 1] === '{') {
        j = skipInterpolation(j + 2, level + 1);
        continue;
      }
      if (text.startsWith(closer, j)) {
        maybeBlank(bodyStart, j, doBlank);
        return j + closer.length;
      }
      j++;
    }
    maybeBlank(bodyStart, Math.min(j, n), doBlank);
    return Math.min(j, n);
  };

  const skipDollarSlashy = (start: number, level: number, doBlank: boolean): number => {
    const bodyStart = start + 2;
    let j = bodyStart;
    while (j < n) {
      if (text[j] === '$') {
        const nx = text[j + 1];
        if (nx === '$' || nx === '/') {
          j += 2;
          continue;
        }
        if (level < MAX_NEST && nx === '{') {
          j = skipInterpolation(j + 2, level + 1);
          continue;
        }
      }
      if (text[j] === '/' && text[j + 1] === '$') {
        maybeBlank(bodyStart, j, doBlank);
        return j + 2;
      }
      j++;
    }
    maybeBlank(bodyStart, n, doBlank);
    return n;
  };

  const skipSlashy = (start: number, level: number, doBlank: boolean): number | undefined => {
    const bodyStart = start + 1;
    let j = bodyStart;
    while (j < n && text[j] !== '\n') {
      if (text[j] === '\\' && text[j + 1] === '/') {
        j += 2;
        continue;
      }
      if (level < MAX_NEST && text[j] === '$' && text[j + 1] === '{') {
        j = skipInterpolation(j + 2, level + 1);
        continue;
      }
      if (text[j] === '/') {
        maybeBlank(bodyStart, j, doBlank);
        return j + 1;
      }
      j++;
    }
    return undefined;
  };

  const skipInterpolation = (start: number, level: number): number => {
    let j = start;
    let depth = 1;
    while (j < n) {
      const c = text[j];
      const nx = text[j + 1];
      if (c === '/' && nx === '/') {
        const end = text.indexOf('\n', j);
        j = end === -1 ? n : end;
        continue;
      }
      if (c === '/' && nx === '*') {
        const end = text.indexOf('*/', j + 2);
        j = end === -1 ? n : end + 2;
        continue;
      }
      if (c === "'" && text.startsWith("'''", j)) {
        j = skipTripleSingle(j, false);
        continue;
      }
      if (c === "'") {
        j = skipSingle(j, false);
        continue;
      }
      if (c === '"' && text.startsWith('"""', j)) {
        j = skipDouble(j, true, level, false);
        continue;
      }
      if (c === '"') {
        j = skipDouble(j, false, level, false);
        continue;
      }
      if (c === '$' && nx === '/' && !isNameChar(text[j - 1]) && text[j - 1] !== '$') {
        j = skipDollarSlashy(j, level, false);
        continue;
      }
      if (c === '/' && slashyCanStart(text, j)) {
        const after = skipSlashy(j, level, false);
        if (after !== undefined) {
          j = after;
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
  if (text[0] === '#' && text[1] === '!') {
    const end = text.indexOf('\n', 0);
    const stop = end === -1 ? n : end;
    blank(out, text, 0, stop);
    i = stop;
  }

  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(out, text, i, stop);
      i = stop;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      blankComment(out, text, i, stop);
      i = stop;
      continue;
    }
    if (ch === "'" && text.startsWith("'''", i)) {
      i = skipTripleSingle(i, true);
      continue;
    }
    if (ch === "'") {
      i = skipSingle(i, true);
      continue;
    }
    if (ch === '"' && text.startsWith('"""', i)) {
      i = skipDouble(i, true, 0, true);
      continue;
    }
    if (ch === '"') {
      i = skipDouble(i, false, 0, true);
      continue;
    }
    if (ch === '$' && next === '/' && !isNameChar(text[i - 1]) && text[i - 1] !== '$') {
      i = skipDollarSlashy(i, 0, true);
      continue;
    }
    if (ch === '/' && slashyCanStart(text, i)) {
      const after = skipSlashy(i, 0, true);
      if (after !== undefined) {
        i = after;
        continue;
      }
    }
    i++;
  }
  return out.join('');
}
