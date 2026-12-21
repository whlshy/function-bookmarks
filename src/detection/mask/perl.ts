import { blank, escapeStep } from './common';

const PAIRED: Record<string, string> = { '{': '}', '(': ')', '[': ']', '<': '>' };
const QUOTE_OPS = new Set(['q', 'qq', 'qw', 'qx', 'qr', 'm', 's', 'tr', 'y']);
const TWO_PART_OPS = new Set(['s', 'tr', 'y']);
const REGEX_OPS = new Set(['m', 'qr', 's']);
const BLOCK_PREV_WORDS = new Set(['sub', 'package', 'use', 'no', 'my', 'our', 'local', 'state', 'goto']);
const REGEX_PREV_WORDS = new Set([
  'if',
  'unless',
  'while',
  'until',
  'elsif',
  'return',
  'and',
  'or',
  'not',
  'split',
  'grep',
  'map',
  'when',
  'print',
  'say',
]);

function regexCanStart(text: string, index: number): boolean {
  let j = index - 1;
  while (j >= 0 && (text[j] === ' ' || text[j] === '\t')) {
    j--;
  }
  if (j < 0 || text[j] === '\n') {
    return true;
  }
  if ('(,=:[!&|?{};~^'.includes(text[j])) {
    return true;
  }
  const word = /([A-Za-z_]\w*)$/.exec(text.slice(Math.max(0, j - 10), j + 1));
  return !!word && REGEX_PREV_WORDS.has(word[1]);
}

function prevWordBefore(text: string, index: number): string | undefined {
  let j = index - 1;
  while (j >= 0 && (text[j] === ' ' || text[j] === '\t')) {
    j--;
  }
  if (j < 0) {
    return undefined;
  }
  if (text[j] === '>' && text[j - 1] === '-') {
    return '->';
  }
  if (text[j] === ':' && text[j - 1] === ':') {
    return '::';
  }
  const m = /([A-Za-z_]\w*)$/.exec(text.slice(Math.max(0, j - 12), j + 1));
  return m?.[1];
}

function isShiftOperator(text: string, index: number): boolean {
  const before = text.slice(Math.max(0, index - 40), index);
  return /[)\]][ \t]*$|(?:^|[^\w$@%])\d[\w.]*[ \t]*$|[$@%]\w+$/.test(before);
}

function skipCharClass(text: string, start: number, stopAtNewline: boolean): number {
  const n = text.length;
  let j = start + 1;
  if (j < n && text[j] === '^') {
    j++;
  }
  if (j < n && text[j] === ']') {
    j++;
  }
  while (j < n && (!stopAtNewline || text[j] !== '\n')) {
    if (text[j] === '\\') {
      j += escapeStep(text, j);
      continue;
    }
    if (text[j] === ']') {
      return j + 1;
    }
    j++;
  }
  return j;
}

function scanDelimited(text: string, openPos: number, isRegex: boolean): number {
  const n = text.length;
  const open = text[openPos];
  const close = PAIRED[open];
  const allowClass = isRegex && open !== '[';
  if (close) {
    let depth = 1;
    let j = openPos + 1;
    while (j < n && depth > 0) {
      if (text[j] === '\\') {
        j += escapeStep(text, j);
        continue;
      }
      if (allowClass && text[j] === '[') {
        j = skipCharClass(text, j, false);
        continue;
      }
      if (text[j] === open) {
        depth++;
      } else if (text[j] === close) {
        depth--;
      }
      j++;
    }
    return j;
  }
  let j = openPos + 1;
  while (j < n) {
    if (text[j] === '\\') {
      j += escapeStep(text, j);
      continue;
    }
    if (allowClass && text[j] === '[') {
      j = skipCharClass(text, j, false);
      continue;
    }
    if (text[j] === open) {
      return j + 1;
    }
    j++;
  }
  return n;
}

export function maskPerl(text: string): string {
  const out = text.split('');
  const n = text.length;
  const pending: { stripSpaces: boolean; word: string }[] = [];
  let i = 0;

  while (i < n) {
    const ch = text[i];

    if (ch === '\n' && pending.length > 0) {
      let pos = i + 1;
      while (pending.length > 0 && pos < n) {
        const h = pending.shift()!;
        while (pos < n) {
          const nl = text.indexOf('\n', pos);
          const lEnd = nl === -1 ? n : nl;
          const lcEnd = lEnd > pos && text[lEnd - 1] === '\r' ? lEnd - 1 : lEnd;
          const raw = text.slice(pos, lcEnd);
          blank(out, text, pos, lcEnd);
          pos = lEnd + 1;
          const candidate = h.stripSpaces ? raw.trimStart() : raw;
          if (candidate === h.word) {
            break;
          }
        }
      }
      pending.length = 0;
      i = Math.min(pos, n);
      continue;
    }

    const lineStart = i === 0 || text[i - 1] === '\n';
    if (lineStart) {
      if (/^__(?:END|DATA)__[ \t]*\r?(?:\n|$)/.test(text.slice(i, i + 20))) {
        blank(out, text, i, n);
        break;
      }
      if (ch === '=' && i + 1 < n && /[A-Za-z]/.test(text[i + 1])) {
        const m = /^=cut\b[^\n]*/m.exec(text.slice(i));
        const stop = m ? i + m.index + m[0].length : n;
        blank(out, text, i, stop);
        i = stop;
        continue;
      }
    }

    if (ch === '#' && (i === 0 || (text[i - 1] !== '$' && text[i - 1] !== '\\'))) {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(out, text, i, stop);
      i = stop;
      continue;
    }

    if (ch === '<' && text[i + 1] === '<' && text[i + 2] !== '<' && (i === 0 || text[i - 1] !== '<')) {
      const slice = text.slice(i, i + 100);
      const qm = /^<<(~?)[ \t]*(['"`])([^'"`\r\n]+)\2/.exec(slice);
      const bm = qm ? undefined : /^<<(?:(~)[ \t]*([A-Za-z_]\w*)|([A-Za-z_]\w*))/.exec(slice);
      if (qm) {
        pending.push({ stripSpaces: qm[1] === '~', word: qm[3] });
        i += qm[0].length;
        continue;
      }
      if (bm && !isShiftOperator(text, i)) {
        pending.push({ stripSpaces: bm[1] === '~', word: bm[2] ?? bm[3] });
        i += bm[0].length;
        continue;
      }
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      let j = i + 1;
      while (j < n && text[j] !== ch) {
        j += escapeStep(text, j);
      }
      blank(out, text, i + 1, Math.min(j, n));
      i = Math.min(j + 1, n);
      continue;
    }

    if (/[a-z]/.test(ch) && (i === 0 || !/[\w$%@&]/.test(text[i - 1]))) {
      const opM = /^(qq|qw|qx|qr|tr|q|m|s|y)(?![A-Za-z0-9_])/.exec(text.slice(i, i + 4));
      if (opM && QUOTE_OPS.has(opM[1])) {
        const op = opM[1];
        const prev = prevWordBefore(text, i);
        if (!prev || (!BLOCK_PREV_WORDS.has(prev) && prev !== '->' && prev !== '::')) {
          let afterOp = i + op.length;
          let hadSpace = false;
          while (afterOp < n && (text[afterOp] === ' ' || text[afterOp] === '\t')) {
            hadSpace = true;
            afterOp++;
          }
          const delim = text[afterOp];
          const isFatComma = delim === '=' && text[afterOp + 1] === '>';
          const validDelim =
            delim &&
            !isFatComma &&
            (hadSpace ? '{([/!|'.includes(delim) : '{([</!|#~%\'"'.includes(delim));
          if (validDelim) {
            const isRegex = REGEX_OPS.has(op);
            let endPos = scanDelimited(text, afterOp, isRegex);
            if (TWO_PART_OPS.has(op) && endPos < n) {
              if (PAIRED[delim]) {
                let p2 = endPos;
                while (p2 < n && /\s/.test(text[p2])) {
                  p2++;
                  if (text[p2] === '#') {
                    const eol = text.indexOf('\n', p2);
                    p2 = eol === -1 ? n : eol;
                  }
                }
                if (p2 < n && !/\w/.test(text[p2])) {
                  endPos = scanDelimited(text, p2, false);
                }
              } else {
                endPos = scanDelimited(text, endPos - 1, false);
              }
            }
            blank(out, text, afterOp, endPos);
            while (endPos < n && /[a-zA-Z]/.test(text[endPos])) {
              endPos++;
            }
            i = endPos;
            continue;
          }
        }
      }
    }

    if (ch === '/' && regexCanStart(text, i)) {
      let j = i + 1;
      let closed = false;
      while (j < n && text[j] !== '\n') {
        if (text[j] === '\\') {
          j += escapeStep(text, j);
          continue;
        }
        if (text[j] === '[') {
          j = skipCharClass(text, j, true);
          continue;
        }
        if (text[j] === '/') {
          closed = true;
          j++;
          break;
        }
        j++;
      }
      if (closed) {
        blank(out, text, i, j);
        i = j;
        continue;
      }
    }

    i++;
  }

  return out.join('');
}
