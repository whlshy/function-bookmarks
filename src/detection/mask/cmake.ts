import { blank, escapeStep } from './common';

function bracketOpen(text: string, at: number): { level: number; len: number } | undefined {
  const m = /^\[(=*)\[/.exec(text.slice(at, at + 40));
  return m ? { level: m[1].length, len: m[0].length } : undefined;
}

export function maskCMake(text: string): string {
  const out = text.split('');
  const n = text.length;
  let i = 0;

  while (i < n) {
    const ch = text[i];
    if (ch === '#') {
      const open = text[i + 1] === '[' ? bracketOpen(text, i + 1) : undefined;
      if (open) {
        const closer = `]${'='.repeat(open.level)}]`;
        const close = text.indexOf(closer, i + 1 + open.len);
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

    if (ch === '[' && (i === 0 || /[\s("]/.test(text[i - 1]))) {
      const open = bracketOpen(text, i);
      if (open) {
        const closer = `]${'='.repeat(open.level)}]`;
        const close = text.indexOf(closer, i + open.len);
        blank(out, text, i + open.len, close === -1 ? n : close);
        i = close === -1 ? n : close + closer.length;
        continue;
      }
    }

    if (ch === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') {
        j += escapeStep(text, j);
      }
      blank(out, text, i + 1, Math.min(j, n));
      i = Math.min(j + 1, n);
      continue;
    }

    i++;
  }

  return out.join('');
}
