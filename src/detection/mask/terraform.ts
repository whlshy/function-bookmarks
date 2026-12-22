import { allLetters } from '../names';
import { blank, blankComment, escapeStep } from './common';
import { heredocsEnd } from './heredoc';

const HEREDOC_RE = allLetters(/^<<(-?)([A-Za-z_][\w-]*)[ \t]*\r?\n/);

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
      blankComment(out, text, i, stop);
      i = stop;
      continue;
    }

    if (ch === '<' && next === '<') {
      const m = HEREDOC_RE.exec(text.slice(i, i + 100));
      if (m) {
        const lineEnd = i + m[0].length - 1;
        const end = heredocsEnd(text, lineEnd, [{ word: m[2], closingIndent: m[1] ? 'any' : 'none' }]);
        blank(out, text, lineEnd, end);
        i = end;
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
