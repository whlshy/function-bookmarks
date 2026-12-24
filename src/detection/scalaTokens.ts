import { matchesAt } from './bodyBrace';
import { MaskedText } from './maskedText';
import { allLetters } from './names';
import { SCALA_OPERATOR_CHAR, SCALA_WORD } from './scalaNames';

const TOKEN_RE = allLetters(new RegExp(String.raw`(?<operator>${SCALA_OPERATOR_CHAR}+)|(?<word>${SCALA_WORD}|\x60[^\x60\n]*\x60)|(?<value>\d\w*(?:\.\d\w*)?|'[ \t]+')|[^]`, 'y'));
const XML_START_RE = allLetters(/<[A-Za-z_!?]/y);
const OPENS = '([{';
const CLOSES = ')]};,';

export type TokenKind = 'word' | 'value' | 'operator' | 'open' | 'close' | 'line break' | 'other' | 'end';

export interface Token {
  kind: TokenKind;
  text: string;
  from: number;
  to: number;
}

function afterGap({ masked, isInString }: MaskedText, at: number): number {
  let i = at;
  while (i < masked.length && (' \t\r'.includes(masked[i]) || (masked[i] === '\n' && isInString(i)))) {
    i++;
  }
  return i;
}

function xmlEnd(source: MaskedText, start: number): number | undefined {
  const { masked, closeOf } = source;
  if (!matchesAt(XML_START_RE, masked, start)) {
    return undefined;
  }
  let i = afterGap(source, start + 2);
  while (masked[i] === '{') {
    i = afterGap(source, (closeOf(i) ?? masked.length) + 1);
  }
  return masked[i] === '>' ? i + 1 : undefined;
}

function stringEnd(source: MaskedText, quote: number): number {
  const { masked } = source;
  const i = afterGap(source, quote + 1);
  return i === masked.length || masked[i] === '"' ? Math.min(i + 1, masked.length) : quote + 1;
}

export function tokenAt(source: MaskedText, at: number): Token {
  const { masked } = source;
  const from = afterGap(source, at);
  const ch = masked[from];
  if (ch === undefined) {
    return { kind: 'end', text: '', from, to: from };
  }
  const valueEnd = ch === '"' ? stringEnd(source, from) : ch === '<' ? xmlEnd(source, from) : undefined;
  if (valueEnd !== undefined) {
    return { kind: 'value', text: ch, from, to: valueEnd };
  }
  TOKEN_RE.lastIndex = from;
  const found = TOKEN_RE.exec(masked)!;
  const { word, value, operator } = found.groups!;
  const single = ch === '\n' ? 'line break' : OPENS.includes(ch) ? 'open' : CLOSES.includes(ch) ? 'close' : 'other';
  return { kind: word ? 'word' : value ? 'value' : operator ? 'operator' : single, text: found[0], from, to: TOKEN_RE.lastIndex };
}
