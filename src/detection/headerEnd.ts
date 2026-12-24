import { afterAngles } from './angles';
import { endAt, matchesAt } from './bodyBrace';
import { lineEndOffset } from './lines';
import { MaskedText } from './maskedText';
import { allLetters } from './names';

const MAX_TYPE_LENGTH = 4000;
const MAX_UNCLOSED_TYPES = 1000;
const LONGEST_WORD_BEFORE_BREAK = 80;
const CODE_RE = /\S/g;
const ANNOTATION_NAME_RE = allLetters(/@(?:\w+:(?!:))?(?:\[[^\]]*\]|(?:[\w.]|`[^`\n]*`)*)/y);

export interface HeaderStyle {
  continuesAfter: RegExp;
  continuesWith: RegExp;
  nextDeclaration: RegExp;
  valueEnd?: (from: number) => number;
  skipAt?: (at: number) => number | undefined;
}

export function nextCodeAt(text: string, from: number): number | undefined {
  CODE_RE.lastIndex = from;
  return CODE_RE.exec(text)?.index;
}

const unclosedTypes = new WeakMap<MaskedText, number>();

export function typeArgumentsEnd(source: MaskedText, open: number): number | undefined {
  const unclosed = unclosedTypes.get(source) ?? 0;
  const end = unclosed < MAX_UNCLOSED_TYPES ? afterAngles(source, open, MAX_TYPE_LENGTH) : undefined;
  if (end === undefined) {
    unclosedTypes.set(source, unclosed + 1);
  }
  return end;
}

export function annotationNameEnd({ masked }: MaskedText, at: number): number {
  return endAt(ANNOTATION_NAME_RE, masked, at)!;
}

export function annotationEnd(source: MaskedText, at: number): number {
  const { masked, closeOf } = source;
  const nameEnd = annotationNameEnd(source, at);
  const open = masked[nameEnd] === '<' ? (typeArgumentsEnd(source, nameEnd) ?? nameEnd) : nameEnd;
  return masked[open] === '(' ? (closeOf(open) ?? open) + 1 : open;
}

function isSpace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r';
}

export function headerStop(source: MaskedText, from: number, { continuesAfter, continuesWith, nextDeclaration, stopsAtValue, skipAt }: HeaderStyle & { stopsAtValue: boolean }): number {
  const { masked, closeOf } = source;
  const continuesFrom = (codeEnd: number, next: number) =>
    matchesAt(continuesWith, masked, next) ||
    (continuesAfter.test(masked.slice(Math.max(from, codeEnd - LONGEST_WORD_BEFORE_BREAK), codeEnd)) && !matchesAt(nextDeclaration, masked, next));
  let codeEnd = from;
  let i = from;
  while (i < masked.length) {
    const ch = masked[i];
    if (isSpace(ch)) {
      i++;
      continue;
    }
    if (ch === '\n') {
      const next = nextCodeAt(masked, i);
      if (next === undefined || !continuesFrom(codeEnd, next)) {
        return i;
      }
      i = next;
      continue;
    }
    if (ch === '@') {
      i = annotationEnd(source, i);
      continue;
    }
    if ('{;)]}'.includes(ch) || (ch === '=' && stopsAtValue)) {
      return i;
    }
    if (ch === '(' || ch === '[') {
      const close = closeOf(i);
      if (close === undefined) {
        return lineEndOffset(masked, from);
      }
      i = close + 1;
    } else {
      i = (ch === '<' ? typeArgumentsEnd(source, i) : skipAt?.(i)) ?? i + 1;
    }
    codeEnd = i;
  }
  return masked.length;
}

export function headerEnd(source: MaskedText, from: number, style: HeaderStyle): number {
  const { masked, closeOf } = source;
  const stop = headerStop(source, from, { ...style, stopsAtValue: style.valueEnd !== undefined });
  switch (masked[stop]) {
    case '{':
      return (closeOf(stop) ?? masked.length - 1) + 1;
    case ';':
      return stop + 1;
    case '=':
      return style.valueEnd!(stop + 1);
    default:
      return stop;
  }
}
