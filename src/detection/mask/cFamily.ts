import { Syntax } from '../types';
import { blank, blankComment, escapeStep, nestedCommentEnd } from './common';
import { allLetters, isNameChar, withAllLetters } from '../names';

const HEREDOC_RE = allLetters(/^<<<[ \t]*(['"]?)([A-Za-z_]\w*)\1\r?\n/);

export interface CFamilyOptions {
  nestedBlock?: boolean;
  hashComment?: boolean;
  quote: 'char' | 'rust' | 'string' | 'none';
  multilineString?: boolean;
  cppRaw?: boolean;
  rustRaw?: boolean;
  backtick?: boolean;
  verbatim?: boolean;
  tripleQuote?: 'escape' | 'raw' | 'rawMulti';
  heredoc?: boolean;
}

export const C_FAMILY: Partial<Record<Syntax, CFamilyOptions>> = {
  cpp: { quote: 'char', cppRaw: true },
  rust: { quote: 'rust', nestedBlock: true, multilineString: true, rustRaw: true },
  go: { quote: 'char', backtick: true },
  java: { quote: 'char', nestedBlock: false, tripleQuote: 'escape' },
  kotlin: { quote: 'char', nestedBlock: true, tripleQuote: 'raw' },
  scala: { quote: 'char', nestedBlock: true, tripleQuote: 'raw' },
  csharp: { quote: 'char', verbatim: true, tripleQuote: 'rawMulti' },
  php: { quote: 'string', hashComment: true, multilineString: true, heredoc: true },
  proto: { quote: 'char' },
  shader: { quote: 'char' },
  solidity: { quote: 'string' },
  prisma: { quote: 'none' },
  verilog: { quote: 'none' },
};

export function maskCFamily(text: string, o: CFamilyOptions): string {
  const out = text.split('');
  maskCFamilyInto(text, out, 0, o, false);
  return out.join('');
}

export function maskCFamilyInto(text: string, out: string[], start: number, o: CFamilyOptions, phpClose: boolean): number {
  const n = text.length;
  let i = start;
  const skip = (from: number, to: number) => {
    blank(out, text, from, Math.min(to, n));
    i = Math.min(to, n);
  };
  const quoted = (start: number, q: string, multiline: boolean): number => {
    let j = start + 1;
    while (j < n && text[j] !== q && (multiline || text[j] !== '\n')) {
      j += escapeStep(text, j);
    }
    blank(out, text, start + 1, Math.min(j, n));
    return Math.min(j + 1, n);
  };
  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];
    if (phpClose && ch === '?' && next === '>') {
      return i;
    }
    if (ch === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      skip(i, end === -1 ? n : end);
      continue;
    }
    if (o.hashComment && ch === '#' && next !== '[') {
      const end = text.indexOf('\n', i);
      skip(i, end === -1 ? n : end);
      continue;
    }
    if (ch === '/' && next === '*') {
      const close = text.indexOf('*/', i + 2);
      const stop = o.nestedBlock ? nestedCommentEnd(text, i, '/*', '*/') : close === -1 ? n : close + 2;
      blankComment(out, text, i, stop);
      i = stop;
      continue;
    }
    const prevWord = i > 0 && (isNameChar(text[i - 1]) || text[i - 1] === '$');
    if (o.cppRaw && ch === 'R' && next === '"') {
      const open = /^R"([^()\\\s]{0,16})\(/.exec(text.slice(i, i + 20));
      if (open) {
        const close = text.indexOf(`)${open[1]}"`, i + open[0].length);
        const stop = close === -1 ? n : close + open[1].length + 2;
        blank(out, text, i + 2, stop - 1);
        i = stop;
        continue;
      }
    }
    if (o.rustRaw && ch === 'r' && (next === '"' || next === '#') && !(isNameChar(text[i - 1]) && text[i - 1] !== 'b')) {
      const open = /^r(#*)"/.exec(text.slice(i, i + 40));
      if (open) {
        const closer = `"${open[1]}`;
        const close = text.indexOf(closer, i + open[0].length);
        const stop = close === -1 ? n : close + closer.length;
        blank(out, text, i + open[0].length, close === -1 ? n : close);
        i = stop;
        continue;
      }
    }
    if (o.verbatim && (ch === '@' || ch === '$') && (next === '"' || (/[@$]/.test(next ?? '') && text[i + 2] === '"'))) {
      const q = next === '"' ? i + 1 : i + 2;
      const prefix = text.slice(i, q);
      if (prefix.includes('@')) {
        let j = q + 1;
        while (j < n) {
          if (text[j] === '"') {
            if (text[j + 1] === '"') {
              j += 2;
              continue;
            }
            break;
          }
          j++;
        }
        blank(out, text, q + 1, j);
        i = Math.min(j + 1, n);
        continue;
      }
    }
    if (o.tripleQuote && ch === '"' && next === '"' && text[i + 2] === '"') {
      if (o.tripleQuote === 'escape') {
        let j = i + 3;
        let close = -1;
        while (j < n) {
          if (text[j] === '\\') {
            j += escapeStep(text, j);
            continue;
          }
          if (text.startsWith('"""', j)) {
            close = j;
            break;
          }
          j++;
        }
        blank(out, text, i + 3, close === -1 ? n : close);
        i = close === -1 ? n : close + 3;
        continue;
      }
      let qCount = 3;
      if (o.tripleQuote === 'rawMulti') {
        while (text[i + qCount] === '"') {
          qCount++;
        }
      }
      const closer = '"'.repeat(qCount);
      const close = text.indexOf(closer, i + qCount);
      blank(out, text, i + qCount, close === -1 ? n : close);
      i = close === -1 ? n : close + qCount;
      continue;
    }
    if (o.heredoc && ch === '<' && text.startsWith('<<<', i)) {
      const open = HEREDOC_RE.exec(text.slice(i, i + 80));
      if (open) {
        const bodyStart = i + open[0].length;
        const endRe = new RegExp(withAllLetters(`^[ \\t]*${open[2]}\\b`), 'm');
        const m = endRe.exec(text.slice(bodyStart));
        const close = m ? bodyStart + m.index : n;
        blank(out, text, bodyStart, close);
        i = close;
        continue;
      }
    }
    if (o.backtick && ch === '`') {
      const close = text.indexOf('`', i + 1);
      blank(out, text, i + 1, close === -1 ? n : close);
      i = close === -1 ? n : close + 1;
      continue;
    }
    if (ch === '"') {
      i = quoted(i, '"', !!o.multilineString);
      continue;
    }
    if (ch === '\'') {
      if (o.quote === 'none') {
        i++;
        continue;
      }
      if (o.quote === 'string') {
        i = quoted(i, '\'', !!o.multilineString);
        continue;
      }
      const m = /^'(?:\\(?:u\{[0-9A-Fa-f]{1,6}\}|x[0-9A-Fa-f]{2}|[0-7]{1,3}|.)|[^\\'\n])'/u.exec(text.slice(i, i + 16));
      if (m) {
        blank(out, text, i + 1, i + m[0].length - 1);
        i += m[0].length;
        continue;
      }
      if (o.quote === 'rust' || prevWord) {
        i++;
        continue;
      }
      i = quoted(i, '\'', false);
      continue;
    }
    i++;
  }
  return n;
}
