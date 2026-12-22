import { blank, blankComment } from './common';
import { Heredoc, heredocsEnd } from './heredoc';
import { rubyHeredocs } from './rubyHeredoc';

const COMMENT_BLOCK_START_RE = /^=begin(?=\s|$)/;
const COMMENT_BLOCK_END_RE = /^=end(?=\s|$).*$/m;

export function maskRuby(text: string): string {
  const out = text.split('');
  const n = text.length;
  const heredocAt = rubyHeredocs(text);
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
    if (lineStart && ch === '=' && COMMENT_BLOCK_START_RE.test(text.slice(i, i + 7))) {
      const m = COMMENT_BLOCK_END_RE.exec(text.slice(i));
      const stop = m ? i + m.index + m[0].length : n;
      blankComment(out, text, i, stop);
      i = stop;
      continue;
    }
    if (ch === '#') {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(out, text, i, stop);
      i = stop;
      continue;
    }
    if (ch === '<' && text[i + 1] === '<') {
      const open = heredocAt(i);
      if (open) {
        heredocs.push(open.heredoc);
        blank(out, text, i + 2, i + open.length);
      }
      i += open?.length ?? 2;
      continue;
    }
    if (ch === '"' || ch === '\'' || ch === '`') {
      let j = i + 1;
      while (j < n && text[j] !== ch) {
        j += text[j] === '\\' ? 2 : 1;
      }
      blank(out, text, i + 1, Math.min(j, n));
      i = j + 1;
      continue;
    }
    i++;
  }
  return out.join('');
}
