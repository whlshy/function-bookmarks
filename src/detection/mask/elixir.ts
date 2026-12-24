import { isNameChar } from '../names';
import { blank, escapeStep } from './common';

const MAX_NEST = 8;

const CLOSED_BY: Record<string, string> = { '(': ')', '[': ']', '{': '}', '<': '>' };
const LOOKS_LIKE_OPERATOR = '/|<';

const SIGIL_RE = /~([a-z]|[A-Z][A-Z0-9]*)("""|'''|[/|"'([{<])/y;
const OPERATOR_BEFORE_SIGIL_RE = /~~~|<<<|<<~|<~>?|===?|!==?|[<>]=|=~/y;

interface Token {
  end: number;
  hidden?: [number, number];
}

interface Literal {
  start: number;
  from: number;
  closer: string;
  interpolates: boolean;
}

function matchAt(re: RegExp, text: string, at: number): RegExpExecArray | null {
  re.lastIndex = at;
  return re.exec(text);
}

function literalAt(text: string, start: number): Literal | undefined {
  const quote = text[start];
  if (quote === '~') {
    const sigil = matchAt(SIGIL_RE, text, start);
    return sigil ? { start, from: SIGIL_RE.lastIndex, closer: CLOSED_BY[sigil[2]] ?? sigil[2], interpolates: /^[a-z]$/.test(sigil[1]) } : undefined;
  }
  if (quote !== '"' && quote !== '\'') {
    return undefined;
  }
  const closer = text.startsWith(quote.repeat(3), start) ? quote.repeat(3) : quote;
  return { start, from: start + closer.length, closer, interpolates: true };
}

function interpolationEnd(text: string, from: number, level: number): number {
  let depth = 1;
  let i = from;
  while (i < text.length && depth > 0) {
    const token = tokenAt(text, i, level);
    if (!token && text[i] === '{') {
      depth++;
    } else if (!token && text[i] === '}') {
      depth--;
    }
    i = token?.end ?? i + 1;
  }
  return i;
}

function literalToken(text: string, { start, from, closer, interpolates }: Literal, level: number): Token {
  const isHeredoc = closer.length === 3;
  const hidesDelimiters = LOOKS_LIKE_OPERATOR.includes(text[from - 1]);
  let isLineStart = false;
  let i = from;
  while (i < text.length) {
    if (text[i] === '\\') {
      i += escapeStep(text, i);
      isLineStart = text[i - 1] === '\n';
      continue;
    }
    if (interpolates && level < MAX_NEST && text.startsWith('#{', i)) {
      i = interpolationEnd(text, i + 2, level + 1);
      isLineStart = false;
      continue;
    }
    if (text.startsWith(closer, i) && (!isHeredoc || isLineStart)) {
      const end = i + closer.length;
      return { end, hidden: hidesDelimiters ? [start + 1, end] : [from, i] };
    }
    isLineStart = text[i] === '\n' || (isLineStart && ' \t\r'.includes(text[i]));
    i++;
  }
  return { end: text.length, hidden: [from, text.length] };
}

function tokenAt(text: string, at: number, level: number): Token | undefined {
  const ch = text[at];
  if (ch === '#') {
    const lineEnd = text.indexOf('\n', at);
    const end = lineEnd === -1 ? text.length : lineEnd;
    return { end, hidden: [at, end] };
  }
  if (ch === '?' && at + 1 < text.length && !isNameChar(text[at - 1]) && !'?!'.includes(text[at - 1] ?? ' ')) {
    const end = Math.min(at + (text[at + 1] === '\\' ? 3 : 2), text.length);
    return { end, hidden: [at + 1, end] };
  }
  if ('~<>=!'.includes(ch) && matchAt(OPERATOR_BEFORE_SIGIL_RE, text, at)) {
    return { end: OPERATOR_BEFORE_SIGIL_RE.lastIndex };
  }
  const literal = literalAt(text, at);
  return literal && literalToken(text, literal, level);
}

export function maskElixir(text: string): string {
  const out = text.split('');
  for (let i = 0; i < text.length; ) {
    const token = tokenAt(text, i, 0);
    if (token?.hidden) {
      blank(out, text, ...token.hidden);
    }
    i = token?.end ?? i + 1;
  }
  return out.join('');
}
