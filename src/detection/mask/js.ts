import { blank, blankComment, escapeStep } from './common';
import { allLetters, isNameChar, isNameStart } from '../names';

const LAST_WORD_RE = allLetters(/([A-Za-z_$][\w$]*)$/);
const GENERIC_ARROW_RE = allLetters(/^<[A-Za-z_$][\w$]*\s*(?:,|extends\b)/);

function regexCanStart(text: string, index: number): boolean {
  let j = index - 1;
  while (j >= 0 && (text[j] === ' ' || text[j] === '\t')) {
    j--;
  }
  if (j < 0 || text[j] === '\n') {
    return true;
  }
  const prev = text[j];
  if ('(,=:[!&|?{};+-*%<>~^'.includes(prev)) {
    return true;
  }
  const word = LAST_WORD_RE.exec(text.slice(Math.max(0, j - 10), j + 1));
  return !!word && ['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'void', 'yield', 'await'].includes(word[1]);
}

export function regexLiteralEnd(text: string, index: number): number | undefined {
  if (!regexCanStart(text, index)) {
    return undefined;
  }
  let j = index + 1;
  let inClass = false;
  while (j < text.length && text[j] !== '\n') {
    const c = text[j];
    if (c === '\\') {
      j += 2;
      continue;
    }
    if (c === '[') {
      inClass = true;
    } else if (c === ']') {
      inClass = false;
    } else if (c === '/' && !inClass) {
      return j + 1;
    }
    j++;
  }
  return undefined;
}

function jsxCanStart(text: string, index: number): boolean {
  const next = text[index + 1] ?? '';
  if (!isNameStart(next) && next !== '$' && next !== '>') {
    return false;
  }
  if (GENERIC_ARROW_RE.test(text.slice(index, index + 80))) {
    return false;
  }
  let j = index - 1;
  while (j >= 0 && /\s/.test(text[j])) {
    j--;
  }
  if (j < 0) {
    return true;
  }
  if ('(,=:[!&|?{};>'.includes(text[j])) {
    return true;
  }
  const word = LAST_WORD_RE.exec(text.slice(Math.max(0, j - 10), j + 1));
  return !!word && ['return', 'yield', 'default', 'case', 'else', 'do', 'await'].includes(word[1]);
}

export function maskJs(text: string, jsx: boolean): string {
  const out = text.split('');
  const n = text.length;
  let i = 0;
  let nest = 0;
  const MAX_NEST = 300;

  const lineComment = () => {
    const end = text.indexOf('\n', i);
    const stop = end === -1 ? n : end;
    blank(out, text, i, stop);
    i = stop;
  };
  const blockComment = () => {
    const end = text.indexOf('*/', i + 2);
    const stop = end === -1 ? n : end + 2;
    blankComment(out, text, i, stop);
    i = stop;
  };
  const quoted = (q: string) => {
    let j = i + 1;
    while (j < n && text[j] !== q && text[j] !== '\n') {
      j += escapeStep(text, j);
    }
    blank(out, text, i + 1, Math.min(j, n));
    i = Math.min(j + 1, n);
  };
  const regex = (): boolean => {
    const end = regexLiteralEnd(text, i);
    if (end === undefined) {
      return false;
    }
    blank(out, text, i + 1, end - 1);
    i = end;
    return true;
  };
  const template = () => {
    i++;
    while (i < n) {
      const ch = text[i];
      if (ch === '\\') {
        blank(out, text, i, Math.min(n, i + 2));
        i += 2;
        continue;
      }
      if (ch === '`') {
        i++;
        return;
      }
      if (ch === '$' && text[i + 1] === '{') {
        i += 2;
        code(true);
        i++;
        continue;
      }
      blank(out, text, i, i + 1);
      i++;
    }
  };
  function code(closeBrace: boolean): void {
    if (closeBrace && nest >= MAX_NEST) {
      return;
    }
    nest++;
    try {
      codeBody(closeBrace);
    } finally {
      nest--;
    }
  }
  function codeBody(closeBrace: boolean): void {
    let depth = 0;
    while (i < n) {
      const ch = text[i];
      const next = text[i + 1];
      if (ch === '/' && next === '/') {
        lineComment();
        continue;
      }
      if (ch === '/' && next === '*') {
        blockComment();
        continue;
      }
      if (ch === '\'' || ch === '"') {
        quoted(ch);
        continue;
      }
      if (ch === '`') {
        template();
        continue;
      }
      if (ch === '/' && regex()) {
        continue;
      }
      if (jsx && ch === '<' && jsxCanStart(text, i)) {
        element();
        continue;
      }
      if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        if (depth === 0 && closeBrace) {
          return;
        }
        depth--;
      }
      i++;
    }
  }
  function element(): void {
    if (nest >= MAX_NEST) {
      i++;
      return;
    }
    nest++;
    try {
      elementBody();
    } finally {
      nest--;
    }
  }
  function elementBody(): void {
    i++;
    if (text[i] === '>') {
      i++;
      children();
      return;
    }
    while (i < n && (isNameChar(text[i]) || '$.:-'.includes(text[i]))) {
      i++;
    }
    while (i < n) {
      const ch = text[i];
      if (ch === '/' && text[i + 1] === '>') {
        i += 2;
        return;
      }
      if (ch === '>') {
        i++;
        children();
        return;
      }
      if (ch === '{') {
        i++;
        code(true);
        i++;
        continue;
      }
      if (ch === '"' || ch === '\'') {
        const close = text.indexOf(ch, i + 1);
        const stop = close === -1 ? n : close;
        blank(out, text, i + 1, stop);
        i = stop + 1;
        continue;
      }
      i++;
    }
  }
  function children(): void {
    while (i < n) {
      const ch = text[i];
      if (ch === '<') {
        if (text[i + 1] === '/') {
          const close = text.indexOf('>', i);
          i = close === -1 ? n : close + 1;
          return;
        }
        element();
        continue;
      }
      if (ch === '{') {
        i++;
        code(true);
        i++;
        continue;
      }
      blank(out, text, i, i + 1);
      i++;
    }
  }

  code(false);
  return out.join('');
}
