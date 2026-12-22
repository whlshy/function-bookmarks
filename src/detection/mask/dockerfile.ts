import { allLetters } from '../names';
import { blank } from './common';
import { Heredoc, heredocsEnd } from './heredoc';
import { shiftOperators } from './shellShift';

const HEREDOC_RE = allLetters(/^<<(-?)(?:(['"])((?:(?!\2)[^\r\n])+)\2|\\?([A-Za-z_][\w.-]*))/);

function lineEnd(text: string, start: number): number {
  const nl = text.indexOf('\n', start);
  return nl === -1 ? text.length : nl;
}

function contentEnd(text: string, start: number, end: number): number {
  return end > start && text[end - 1] === '\r' ? end - 1 : end;
}

function trailingEscapeIndex(text: string, start: number, end: number, esc: string): number {
  let k = end - 1;
  while (k >= start && (text[k] === ' ' || text[k] === '\t')) {
    k--;
  }
  return k >= start && text[k] === esc ? k : -1;
}

function collectHeredocs(text: string, start: number, end: number, isShift: (at: number) => boolean, out: Heredoc[]): void {
  let i = start;
  let quote = '';
  while (i < end) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\' && quote === '"') {
        i += 2;
        continue;
      }
      if (ch === quote) {
        quote = '';
      }
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i++;
      continue;
    }
    if (ch === '<' && text[i + 1] === '<' && i > start && /[ \t]/.test(text[i - 1]) && !isShift(i)) {
      const m = HEREDOC_RE.exec(text.slice(i, Math.min(end, i + 200)));
      if (m) {
        out.push({ word: m[3] ?? m[4], closingIndent: m[1] ? 'tabs' : 'none' });
        i += m[0].length;
        continue;
      }
    }
    i++;
  }
}

export function maskDockerfile(text: string): string {
  const out = text.split('');
  const n = text.length;
  let esc = '\\';
  let inDirectives = true;
  let pos = 0;
  let shifts: ReadonlySet<number> | undefined;
  const isShift = (at: number) => (shifts ??= shiftOperators(text)).has(at);

  while (pos < n) {
    const end = lineEnd(text, pos);
    const cEnd = contentEnd(text, pos, end);
    const line = text.slice(pos, cEnd);
    const trimmed = line.trimStart();

    if (trimmed.length === 0) {
      inDirectives = false;
      pos = end + 1;
      continue;
    }

    if (trimmed[0] === '#') {
      if (inDirectives) {
        const dir = /^#[ \t]*escape[ \t]*=[ \t]*([\\`])[ \t]*$/i.exec(trimmed);
        if (dir) {
          esc = dir[1];
        } else if (!/^#[ \t]*[a-z]+\s*=/i.test(trimmed)) {
          inDirectives = false;
        }
      }
      blank(out, text, pos, cEnd);
      pos = end + 1;
      continue;
    }

    inDirectives = false;
    const isFrom = /^from(?:[ \t]|$)/i.test(trimmed) || (trimmed.length >= 5 && /^from/i.test(trimmed) && trimmed[4] === esc);
    const heredocs: Heredoc[] = [];
    collectHeredocs(text, pos, cEnd, isShift, heredocs);

    let escIdx = trailingEscapeIndex(text, pos, cEnd, esc);
    if (isFrom && esc !== '\\' && escIdx !== -1) {
      out[escIdx] = '\\';
    }
    let continuing = escIdx !== -1;
    pos = end + 1;

    while (continuing && pos < n) {
      const lEnd = lineEnd(text, pos);
      const lcEnd = contentEnd(text, pos, lEnd);
      const lTrimmed = text.slice(pos, lcEnd).trimStart();

      if (lTrimmed.length === 0 || lTrimmed[0] === '#') {
        if (lTrimmed.length > 0) {
          blank(out, text, pos, lcEnd);
        }
        pos = lEnd + 1;
        continue;
      }

      collectHeredocs(text, pos, lcEnd, isShift, heredocs);
      escIdx = trailingEscapeIndex(text, pos, lcEnd, esc);
      if (!isFrom) {
        blank(out, text, pos, lcEnd);
      } else if (esc !== '\\' && escIdx !== -1) {
        out[escIdx] = '\\';
      }
      continuing = escIdx !== -1;
      pos = lEnd + 1;
    }

    if (heredocs.length) {
      const closed = heredocsEnd(text, pos - 1, heredocs);
      blank(out, text, pos - 1, closed);
      pos = closed + 1;
    }
  }

  return out.join('');
}
