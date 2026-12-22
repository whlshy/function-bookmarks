import { allLetters } from '../names';
import { blank } from './common';
import { Heredoc, heredocCloser, heredocsEnd } from './heredoc';
import { shiftOperators } from './shellShift';

const HEREDOC_RE = allLetters(/^<<(-?)[ \t]*(?:(['"])((?:(?!\2)[^\r\n])+)\2|\\?([\w!%+.:/^~@-]+))/);
const PLAIN_WORD_RE = allLetters(/^[A-Za-z_]/);

const BEFORE_COMMENT = ' \t\n;|&()<>';
const MAX_NEST = 8;

function shellHeredocs(text: string): (at: number) => { heredoc: Heredoc; length: number } | undefined {
  const closesLater = heredocCloser(text);
  let shifts: ReadonlySet<number> | undefined;
  return (at) => {
    const open = HEREDOC_RE.exec(text.slice(at, at + 200));
    if (!open || (shifts ??= shiftOperators(text)).has(at)) {
      return undefined;
    }
    const heredoc: Heredoc = { word: open[3] ?? open[4], closingIndent: open[1] ? 'tabs' : 'none' };
    return open[3] || PLAIN_WORD_RE.test(open[4]) || closesLater(heredoc, at) ? { heredoc, length: open[0].length } : undefined;
  };
}

export function maskShell(text: string): string {
  const out = text.split('');
  const n = text.length;
  const heredocAt = shellHeredocs(text);
  let unclosedCommand = false;

  const quotedEnd = (start: number, quote: string, escapes: boolean, nest: number): number => {
    let j = start + 1;
    while (j < n && text[j] !== quote) {
      if (escapes && text[j] === '\\') {
        j += 2;
        continue;
      }
      if (quote === '"' && text[j] === '$' && text[j + 1] === '(' && text[j + 2] !== '(' && nest < MAX_NEST && !unclosedCommand) {
        const end = commandsEnd(j + 2, nest + 1);
        if (end !== undefined) {
          j = end;
          continue;
        }
      }
      j++;
    }
    return Math.min(j + 1, n);
  };

  const commandsEnd = (start: number, nest: number): number | undefined => {
    const hide = (from: number, to: number) => {
      if (nest === 0) {
        blank(out, text, from, Math.min(to, n));
      }
    };
    const skipQuoted = (at: number, quote: string, escapes: boolean): number => {
      const end = quotedEnd(at, quote, escapes, nest);
      hide(at + 1, text[end - 1] === quote && end - 1 > at ? end - 1 : end);
      return end;
    };
    let heredocs: Heredoc[] = [];
    let openParens = 0;
    let i = start;
    while (i < n) {
      const ch = text[i];
      if (ch === '\n' && heredocs.length) {
        const end = heredocsEnd(text, i, heredocs);
        hide(i, end);
        heredocs = [];
        i = Math.max(i + 1, end);
      } else if (ch === '\\') {
        i += 2;
      } else if (ch === '#' && (i === 0 || BEFORE_COMMENT.includes(text[i - 1]))) {
        const end = text.indexOf('\n', i);
        const stop = end === -1 ? n : end;
        hide(i, stop);
        i = stop;
      } else if (ch === '\'') {
        i = skipQuoted(i, ch, text[i - 1] === '$');
      } else if (ch === '"' || ch === '`') {
        i = skipQuoted(i, ch, true);
      } else if ((ch === '{' || ch === '}') && text[i + 1] === ')' && (i === 0 || /[\s|(]/.test(text[i - 1]))) {
        hide(i, i + 1);
        i += 1;
      } else if (ch === '<' && text.startsWith('<<<', i)) {
        i += 3;
      } else if (ch === '<' && text[i + 1] === '<') {
        const open = heredocAt(i);
        if (open) {
          heredocs.push(open.heredoc);
          hide(i + 2, i + open.length);
        }
        i += open?.length ?? 2;
      } else {
        if (nest > 0 && ch === ')' && openParens-- === 0) {
          return i + 1;
        }
        if (ch === '(') {
          openParens++;
        }
        i++;
      }
    }
    unclosedCommand ||= nest > 0;
    return undefined;
  };

  commandsEnd(0, 0);
  return out.join('');
}
