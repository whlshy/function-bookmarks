import { blank, blankComment, escapeStep } from './common';
import { regexLiteralEnd } from './js';

const MAX_NEST = 8;
const TEMPLATE_OPEN_RE = /<(script|style)\b[^>]*>|<!--|\{\/\*/gi;

function maskFrontmatter(text: string, out: string[], start: number): number {
  const n = text.length;

  const skipQuoted = (pos: number, q: string, doBlank: boolean): number => {
    let j = pos + 1;
    while (j < n && text[j] !== q && text[j] !== '\n') {
      j += escapeStep(text, j);
    }
    if (doBlank) {
      blank(out, text, pos + 1, Math.min(j, n));
    }
    return j < n && text[j] === q ? j + 1 : Math.min(j, n);
  };

  const skipTemplate = (pos: number, level: number, doBlank: boolean): number => {
    let j = pos + 1;
    while (j < n) {
      if (text[j] === '\\') {
        j += escapeStep(text, j);
        continue;
      }
      if (text[j] === '`') {
        if (doBlank) {
          blank(out, text, pos + 1, j);
        }
        return j + 1;
      }
      if (level < MAX_NEST && text[j] === '$' && text[j + 1] === '{') {
        if (doBlank) {
          blank(out, text, pos + 1, j);
        }
        j = skipExpr(j + 2, level + 1);
        pos = j - 1;
        continue;
      }
      j++;
    }
    if (doBlank) {
      blank(out, text, pos + 1, n);
    }
    return n;
  };

  const skipExpr = (pos: number, level: number): number => {
    let j = pos;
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
      const regexEnd = c === '/' ? regexLiteralEnd(text, j) : undefined;
      if (regexEnd !== undefined) {
        j = regexEnd;
        continue;
      }
      if (c === '"' || c === "'") {
        j = skipQuoted(j, c, false);
        continue;
      }
      if (c === '`') {
        j = skipTemplate(j, level, false);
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

  let i = start;
  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];

    if (i === start || text[i - 1] === '\n') {
      const nl = text.indexOf('\n', i);
      const line = text.slice(i, nl === -1 ? n : nl);
      if (/^[ \t]*---[ \t]*\r?$/.test(line)) {
        return nl === -1 ? n : nl + 1;
      }
    }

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

    const regexEnd = ch === '/' ? regexLiteralEnd(text, i) : undefined;
    if (regexEnd !== undefined) {
      blank(out, text, i + 1, regexEnd - 1);
      i = regexEnd;
      continue;
    }

    if (ch === '"' || ch === "'") {
      i = skipQuoted(i, ch, true);
      continue;
    }

    if (ch === '`') {
      i = skipTemplate(i, 0, true);
      continue;
    }

    i++;
  }

  return n;
}

export function maskAstro(text: string): string {
  const out = text.split('');
  let start = 0;
  const openFm = /^[ \t\r\n]*---[ \t]*\r?\n/.exec(text);
  if (openFm) {
    start = maskFrontmatter(text, out, openFm[0].length);
  }

  TEMPLATE_OPEN_RE.lastIndex = start;
  for (let m = TEMPLATE_OPEN_RE.exec(text); m; m = TEMPLATE_OPEN_RE.exec(text)) {
    if (m[0] === '<!--') {
      const end = text.indexOf('-->', m.index + 4);
      const stop = end < 0 ? text.length : end + 3;
      blank(out, text, m.index, stop);
      TEMPLATE_OPEN_RE.lastIndex = stop;
    } else if (m[0] === '{/*') {
      const end = text.indexOf('*/}', m.index + 3);
      const stop = end < 0 ? text.length : end + 3;
      blank(out, text, m.index, stop);
      TEMPLATE_OPEN_RE.lastIndex = stop;
    } else {
      const close = new RegExp(`</${m[1]}[ \\t]*>`, 'ig');
      close.lastIndex = TEMPLATE_OPEN_RE.lastIndex;
      const c = close.exec(text);
      TEMPLATE_OPEN_RE.lastIndex = c ? c.index + c[0].length : text.length;
    }
  }

  return out.join('');
}
