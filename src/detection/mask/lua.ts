import { blank, escapeStep, longBracket } from './common';

const SKIPPED_SPACES_RE = /\\z\s*/y;
const FIRST_LINE_RE = /^ ?#[^\n]*/;

function stepInString(text: string, at: number): number {
  SKIPPED_SPACES_RE.lastIndex = at;
  return SKIPPED_SPACES_RE.exec(text)?.[0].length ?? escapeStep(text, at);
}

export function maskLua(text: string): string {
  const out = text.split('');
  const n = text.length;
  let i = FIRST_LINE_RE.exec(text)?.[0].length ?? 0;
  blank(out, text, 0, i);
  while (i < n) {
    const ch = text[i];
    if (ch === '-' && text[i + 1] === '-') {
      const open = text[i + 2] === '[' ? longBracket(text, i + 2) : undefined;
      if (open) {
        const closer = `]${'='.repeat(open.level)}]`;
        const close = text.indexOf(closer, i + 2 + open.len);
        const stop = close === -1 ? n : close + closer.length;
        blank(out, text, i, stop);
        i = stop;
        continue;
      }
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(out, text, i, stop);
      i = stop;
      continue;
    }
    if (ch === '[') {
      const open = longBracket(text, i);
      if (open) {
        const closer = `]${'='.repeat(open.level)}]`;
        const close = text.indexOf(closer, i + open.len);
        blank(out, text, i + open.len, close === -1 ? n : close);
        i = close === -1 ? n : close + closer.length;
        continue;
      }
    }
    if (ch === '"' || ch === '\'') {
      let j = i + 1;
      while (j < n && text[j] !== ch && text[j] !== '\n') {
        j += stepInString(text, j);
      }
      blank(out, text, i + 1, Math.min(j, n));
      i = Math.min(j + 1, n);
      continue;
    }
    i++;
  }
  return out.join('');
}
