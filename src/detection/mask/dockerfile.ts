import { allLetters } from '../names';
import { blank } from './common';
import { Heredoc, heredocCloser, heredocsEnd } from './heredoc';
import { ShellExpansions } from './shellExpansion';

const HEREDOC_RE = allLetters(/^<<(-?)(?:(['"])((?:(?!\2)[^\r\n])+)\2|\\?([A-Za-z_][\w.-]*))/);

const HOLDS_HEREDOC_RE = /^(?:run|copy|add|onbuild)[ \t\\`]/i;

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

function heredocCollector(text: string, esc: string, closesLater: (heredoc: Heredoc, from: number) => boolean): { found: Heredoc[]; read(start: number, end: number): void } {
  const expansions = new ShellExpansions(text);
  const found: Heredoc[] = [];
  let quote = '';
  let resumeAt = 0;
  const read = (start: number, end: number) => {
    let i = Math.max(start, resumeAt);
    while (i < end) {
      const ch = text[i];
      const expanded = quote ? undefined : expansions.expansionEnd(i);
      const m = !quote && ch === '<' && /[ \t]/.test(text[i - 1] ?? '') ? HEREDOC_RE.exec(text.slice(i, Math.min(end, i + 200))) : null;
      const heredoc: Heredoc | undefined = m ? { word: m[3] ?? m[4], closingIndent: m[1] ? 'tabs' : 'none' } : undefined;
      if (ch === esc && quote !== "'") {
        i += 2;
      } else if (expanded !== undefined) {
        i = expanded;
      } else if (m && heredoc && closesLater(heredoc, i)) {
        found.push(heredoc);
        i += m[0].length;
      } else {
        if (ch === quote || (!quote && (ch === '"' || ch === "'"))) {
          quote = quote ? '' : ch;
        }
        i++;
      }
    }
    resumeAt = i;
  };
  return { found, read };
}

export function maskDockerfile(text: string): string {
  const out = text.split('');
  const n = text.length;
  let esc = '\\';
  let inDirectives = true;
  const closesLater = heredocCloser(text);
  let pos = 0;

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
    const heredocs = heredocCollector(text, esc, closesLater);
    const mayHoldHeredocs = HOLDS_HEREDOC_RE.test(trimmed);
    if (mayHoldHeredocs) {
      heredocs.read(pos, cEnd);
    }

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

      if (mayHoldHeredocs) {
        heredocs.read(pos, lcEnd);
      }
      escIdx = trailingEscapeIndex(text, pos, lcEnd, esc);
      if (!isFrom) {
        blank(out, text, pos, lcEnd);
      } else if (esc !== '\\' && escIdx !== -1) {
        out[escIdx] = '\\';
      }
      continuing = escIdx !== -1;
      pos = lEnd + 1;
    }

    if (heredocs.found.length) {
      const closed = heredocsEnd(text, pos - 1, heredocs.found);
      blank(out, text, pos - 1, closed);
      pos = closed + 1;
    }
  }

  return out.join('');
}
