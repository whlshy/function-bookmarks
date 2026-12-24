import { allLetters, isNameChar } from '../names';
import { blank, escapeStep } from './common';
import { Heredoc, heredocCloser, heredocsEnd } from './heredoc';

const PAIRED: Record<string, string> = { '{': '}', '(': ')', '[': ']', '<': '>' };
const QUOTE_OPS = new Set(['q', 'qq', 'qw', 'qx', 'qr', 'm', 's', 'tr', 'y']);
const NEVER_DELIMITERS = ')]};>';
const DELIMITERS_AFTER_SPACE = '{([/!|';
const DELIMITERS_ON_NEXT_LINE = '{([';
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

const QUOTE_NAMED_VARIABLES = ['"', "'", '`'];
const LAST_WORD_RE = allLetters(/([A-Za-z_]\w*)$/);
const OPERAND_END_RE = allLetters(/[)\]][ \t]*$|(?:^|[^\w$@%])\d[\w.]*[ \t]*$|[$@%]\w+[ \t]*$/);
const MAX_SUBSCRIPT = 500;
const SUBSCRIPT_BEFORE_RE = allLetters(/(?:[$@%][\w:]+[ \t]*|[$@%&]#?|->[ \t]*|[}\]])$/);
const FILE_HANDLE_RE = allLetters(/(?<![\w$@%&>])(?:print|printf|say)[ \t]*\(?[ \t]*\$\w+[ \t]+$/);
const BARE_HEREDOC_RE = allLetters(/^<<(?:(~)[ \t]*([A-Za-z_]\w*)|([A-Za-z_]\w*))/);
const QUOTED_HEREDOC_RE = /^<<(~?)[ \t]*(['"`])((?:(?!\2)[^\r\n])+)\2/;
const POD_END_RE = allLetters(/^=cut\b[^\n]*/m);
const QUOTE_OP_RE = allLetters(/^(qq|qw|qx|qr|tr|q|m|s|y)\b/);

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
  const word = LAST_WORD_RE.exec(text.slice(Math.max(0, j - 10), j + 1));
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
  const m = LAST_WORD_RE.exec(text.slice(Math.max(0, j - 12), j + 1));
  return m?.[1];
}

function isShiftOperator(text: string, out: readonly string[], index: number): boolean {
  const before = text.slice(Math.max(0, index - 120), index);
  const last = lastBefore(text, index);
  return text[last] === '}' ? closesSubscript(out, last) : OPERAND_END_RE.test(before) && !FILE_HANDLE_RE.test(before);
}

function lastBefore(text: string, index: number): number {
  let last = index - 1;
  while (text[last] === ' ' || text[last] === '\t') {
    last--;
  }
  return last;
}

function afterCharClass(text: string, start: number): number {
  let j = start + 1;
  if (text[j] === '^') {
    j++;
  }
  if (text[j] === ']') {
    j++;
  }
  while (j < text.length && text[j] !== ']' && text[j] !== '\n') {
    j += escapeStep(text, j);
  }
  return j + 1;
}

function closesSubscript(out: readonly string[], close: number): boolean {
  let depth = 0;
  for (let i = close; i >= 0 && close - i < MAX_SUBSCRIPT; i--) {
    if (out[i] === '}') {
      depth++;
    } else if (out[i] === '{') {
      depth--;
      if (depth === 0) {
        return SUBSCRIPT_BEFORE_RE.test(out.slice(Math.max(0, i - 80), i).join(''));
      }
    }
  }
  return false;
}

function slashRegexEnd(text: string, out: readonly string[], start: number): number | undefined {
  const before = lastBefore(text, start);
  if (text[before] === '}' && closesSubscript(out, before)) {
    return undefined;
  }
  const oneLineOnly = text[before] === '}';
  for (let j = start + 1; j < text.length; j += escapeStep(text, j)) {
    if (text[j] === '/') {
      return j + 1;
    }
    if (oneLineOnly && text[j] === '\n') {
      return undefined;
    }
  }
  return undefined;
}

function scanDelimited(text: string, openPos: number, isRegex: boolean): number {
  const n = text.length;
  const open = text[openPos];
  const close = PAIRED[open];
  const hasClasses = isRegex && open !== '[';
  if (close) {
    let depth = 1;
    let j = openPos + 1;
    while (j < n && depth > 0) {
      if (text[j] === '\\') {
        j += escapeStep(text, j);
        continue;
      }
      if (hasClasses && text[j] === '[') {
        j = afterCharClass(text, j);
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
    if (hasClasses && text[j] === '[') {
      j = afterCharClass(text, j);
      continue;
    }
    if (text[j] === open) {
      return j + 1;
    }
    j++;
  }
  return n;
}

function heredocAt(text: string, out: readonly string[], at: number, closesLater: (heredoc: Heredoc, from: number) => boolean): { heredoc: Heredoc; length: number } | undefined {
  const slice = text.slice(at, at + 200);
  const quoted = QUOTED_HEREDOC_RE.exec(slice);
  if (quoted && isShiftOperator(text, out, at)) {
    return undefined;
  }
  if (quoted) {
    return { heredoc: { word: quoted[3], closingIndent: quoted[1] ? 'any' : 'none' }, length: quoted[0].length };
  }
  const bare = BARE_HEREDOC_RE.exec(slice);
  if (!bare || isShiftOperator(text, out, at)) {
    return undefined;
  }
  const heredoc: Heredoc = { word: bare[2] ?? bare[3], closingIndent: bare[1] ? 'any' : 'none' };
  return closesLater(heredoc, at) ? { heredoc, length: bare[0].length } : undefined;
}

function quoteDelimiterAt(text: string, at: number, op: string): number | undefined {
  const isFileTest = op === 's' && text[at - 1] === '-';
  const afterOp = at + op.length;
  const spaces = /^\s*/.exec(text.slice(afterOp, afterOp + 200))![0];
  const delimiter = afterOp + spaces.length;
  const ch = text[delimiter];
  if (!ch || isFileTest || (ch === '=' && '>=~'.includes(text[delimiter + 1])) || (ch === ':' && text[delimiter + 1] === ':')) {
    return undefined;
  }
  if (!spaces) {
    return NEVER_DELIMITERS.includes(ch) ? undefined : delimiter;
  }
  return (spaces.includes('\n') ? DELIMITERS_ON_NEXT_LINE : DELIMITERS_AFTER_SPACE).includes(ch) ? delimiter : undefined;
}

export function maskPerl(text: string): string {
  const out = text.split('');
  const n = text.length;
  const closesLater = heredocCloser(text);
  let heredocs: Heredoc[] = [];
  let i = 0;

  while (i < n) {
    const ch = text[i];

    if (ch === '\n' && heredocs.length) {
      const end = heredocsEnd(text, i, heredocs);
      blank(out, text, i, end);
      heredocs = [];
      i = Math.max(i + 1, end);
      continue;
    }

    const lineStart = i === 0 || text[i - 1] === '\n';
    if (lineStart) {
      if (/^__(?:END|DATA)__[ \t]*\r?(?:\n|$)/.test(text.slice(i, i + 20))) {
        blank(out, text, i, n);
        break;
      }
      if (ch === '=' && i + 1 < n && /[A-Za-z]/.test(text[i + 1])) {
        const m = POD_END_RE.exec(text.slice(i));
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
      const open = heredocAt(text, out, i, closesLater);
      if (open) {
        heredocs.push(open.heredoc);
        blank(out, text, i + 2, i + open.length);
        i += open.length;
        continue;
      }
    }

    if (ch === '$' && QUOTE_NAMED_VARIABLES.includes(text[i + 1]) && text[i - 1] !== '$') {
      i += 2;
      continue;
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

    if (/[a-z]/.test(ch) && !isNameChar(text[i - 1]) && (i === 0 || !'$%@&'.includes(text[i - 1]))) {
      const opM = QUOTE_OP_RE.exec(text.slice(i, i + 4));
      if (opM && QUOTE_OPS.has(opM[1])) {
        const op = opM[1];
        const prev = prevWordBefore(text, i);
        if (!prev || (!BLOCK_PREV_WORDS.has(prev) && prev !== '->' && prev !== '::')) {
          const afterOp = quoteDelimiterAt(text, i, op);
          if (afterOp !== undefined) {
            const delim = text[afterOp];
            let endPos = scanDelimited(text, afterOp, REGEX_OPS.has(op));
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
                if (p2 < n && !isNameChar(text[p2])) {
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

    let regexEnd = ch === '/' && regexCanStart(text, i) ? slashRegexEnd(text, out, i) : undefined;
    if (regexEnd !== undefined) {
      while (/[a-z]/.test(text[regexEnd] ?? '')) {
        regexEnd++;
      }
      blank(out, text, i, regexEnd);
      i = regexEnd;
      continue;
    }

    i++;
  }

  return out.join('');
}
