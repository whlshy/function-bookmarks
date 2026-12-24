import { lineEndOffset } from '../lines';
import { execAt } from '../matches';
import { Syntax } from '../types';
import { blank, blankComment, escapeStep, nestedCommentEnd, SHARED_BRACES } from './common';
import { Directives, DirectiveStyle } from './directives';
import { maskStrings, StringStyle } from './interpolation';
import { CSHARP_STRINGS, JAVA_STRINGS, KOTLIN_STRINGS, PHP_STRINGS, SWIFT_STRINGS } from './stringStyles';
import { allLetters, isNameChar, withAllLetters } from '../names';

const WIDE_PREFIX_RE = allLetters(/(?<![\w$])(?:L|u8?|U)$/);
const SHARED_BRACE_RE = new RegExp(`[${SHARED_BRACES}]`, 'g');
const HEREDOC_RE = allLetters(/^<<<[ \t]*(['"]?)([A-Za-z_]\w*)\1\r?\n/);

export interface CFamilyOptions {
  nestedBlock?: boolean;
  hashComment?: boolean;
  quote: 'char' | 'rust' | 'string' | 'none';
  multilineString?: boolean;
  cppRaw?: boolean;
  rustRaw?: boolean;
  backtick?: boolean;
  quotedNames?: boolean;
  strings?: StringStyle;
  heredoc?: boolean;
  directives?: DirectiveStyle;
}

export const C_FAMILY: Partial<Record<Syntax, CFamilyOptions>> = {
  cpp: { quote: 'char', cppRaw: true, directives: 'continued' },
  rust: { quote: 'rust', nestedBlock: true, multilineString: true, rustRaw: true },
  go: { quote: 'char', backtick: true },
  java: { quote: 'char', strings: JAVA_STRINGS },
  kotlin: { quote: 'char', quotedNames: true, nestedBlock: true, strings: KOTLIN_STRINGS },
  swift: { quote: 'none', quotedNames: true, nestedBlock: true, strings: SWIFT_STRINGS },
  csharp: { quote: 'char', strings: CSHARP_STRINGS, directives: 'one line' },
  php: { quote: 'none', hashComment: true, strings: PHP_STRINGS, heredoc: true },
  proto: { quote: 'char' },
  shader: { quote: 'char', directives: 'continued' },
  solidity: { quote: 'string' },
  prisma: { quote: 'none' },
  verilog: { quote: 'none' },
};

export function maskCFamily(text: string, o: CFamilyOptions): string {
  const out = (o.directives ? text.replace(SHARED_BRACE_RE, ' ') : text).split('');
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
  const maskStringAt = o.strings && maskStrings(out, text, o.strings);
  const directives = o.directives && new Directives(text, out, o.directives);
  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];
    const directiveEnd = ch === '#' ? directives?.endAt(i) : undefined;
    if (directiveEnd !== undefined) {
      i = directiveEnd;
      continue;
    }
    if (phpClose && ch === '?' && next === '>') {
      return i;
    }
    if ((ch === '/' && next === '/') || (o.hashComment && ch === '#' && next !== '[')) {
      const end = lineEndOffset(text, i);
      const close = phpClose ? text.indexOf('?>', i) : -1;
      skip(i, close === -1 ? end : Math.min(end, close));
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
        blank(out, text, i + 2, close === -1 ? n : stop - 1);
        i = stop;
        continue;
      }
    }
    if (o.rustRaw && ch === 'r' && (next === '"' || next === '#') && !isNameChar(text['bc'.includes(text[i - 1] || ' ') ? i - 2 : i - 1])) {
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
    const stringEnd = maskStringAt?.(i);
    if (stringEnd !== undefined) {
      i = stringEnd;
      continue;
    }
    if (o.heredoc && ch === '<' && text.startsWith('<<<', i)) {
      const open = HEREDOC_RE.exec(text.slice(i, i + 80));
      if (open) {
        const bodyStart = i + open[0].length;
        const close = execAt(new RegExp(withAllLetters(`^[ \\t]*${open[2]}\\b`), 'gm'), text, bodyStart)?.index ?? n;
        blank(out, text, bodyStart, close);
        i = close;
        continue;
      }
    }
    if (o.quotedNames && ch === '`') {
      const close = text.slice(i + 1, lineEndOffset(text, i)).indexOf('`');
      blank(out, text, i + 1, i + 1 + Math.max(0, close));
      i += close + 2;
      continue;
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
      if (o.quote === 'rust' || (prevWord && !WIDE_PREFIX_RE.test(text.slice(Math.max(0, i - 3), i)))) {
        i++;
        continue;
      }
      i = quoted(i, '\'', false);
      continue;
    }
    i++;
  }
  directives?.finish();
  return n;
}
