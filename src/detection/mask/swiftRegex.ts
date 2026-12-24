import { isNameChar } from '../names';
import { escapeAt, OpenedString, Searches } from './interpolation';

const EXTENDED_OPEN_RE = /(#+)\/([ \t]*\r?\n)?/y;
const CASE_PATH_RE = /[A-Z]\w*(?:\.\w+)*\s*[,)]/y;
const OPERATORS_BEFORE = '\n([{,;:=!&|?+-*%<>~^';
const EXPRESSION_WORDS = new Set(['return', 'in', 'case', 'try', 'await', 'throw', 'if', 'while', 'guard', 'switch', 'else', 'where', 'yield']);

function closerAfter(text: string, closer: string, from: number, searches: Searches): number {
  const { last } = searches;
  if (last?.closer === closer && from >= last.from && (last.found === -1 || last.found >= from)) {
    return last.found;
  }
  const found = text.indexOf(closer, from);
  searches.last = { closer, from, found };
  return found;
}

function endsOperand(ch: string | undefined): boolean {
  return isNameChar(ch) || ch === ')' || ch === ']';
}

function startsExpression(text: string, at: number): boolean {
  let before = at - 1;
  while (text[before] === ' ' || text[before] === '\t') {
    before--;
  }
  if (before < 0 || text.startsWith('*/', before - 1)) {
    return true;
  }
  if (before === at - 1 && '!?'.includes(text[before]) && endsOperand(text[before - 1])) {
    return false;
  }
  if (OPERATORS_BEFORE.includes(text[before])) {
    return true;
  }
  let start = before;
  while (isNameChar(text[start])) {
    start--;
  }
  return text[start] !== '.' && EXPRESSION_WORDS.has(text.slice(start + 1, before + 1));
}

function closesOnSameLine(text: string, from: number): boolean {
  let groups = 0;
  let openSets = 0;
  for (let i = from; i < text.length && text[i] !== '\n'; i++) {
    const ch = text[i];
    if (ch === '\\') {
      i++;
    } else if (ch === '/') {
      return i > from && !' \t'.includes(text[i - 1]) && !'/*'.includes(text[i + 1] ?? ' ');
    } else if (ch === '[' || ch === ']') {
      openSets = Math.max(0, openSets + (ch === '[' ? 1 : -1));
    } else if (ch === '(' && !openSets) {
      groups++;
    } else if (ch === ')' && !openSets && --groups < 0) {
      return false;
    }
  }
  return false;
}

function bareRegexAt(text: string, at: number): OpenedString | undefined {
  CASE_PATH_RE.lastIndex = at + 1;
  const isRegex = !' \t\r\n'.includes(text[at + 1] ?? '\n') && !CASE_PATH_RE.test(text) && closesOnSameLine(text, at + 1) && startsExpression(text, at);
  return isRegex ? { from: at + 1, isMultiline: false, tokenAt: (i) => (text[i] === '/' ? { kind: 'close', end: i + 1 } : escapeAt(text, i)) } : undefined;
}

export function swiftRegexAt(text: string, at: number, searches: Searches): OpenedString | undefined {
  if (text[at] === '/') {
    return bareRegexAt(text, at);
  }
  EXTENDED_OPEN_RE.lastIndex = at;
  const m = text[at] === '#' ? EXTENDED_OPEN_RE.exec(text) : null;
  if (!m) {
    return undefined;
  }
  const closer = `/${m[1]}`;
  const from = at + closer.length;
  return {
    from,
    isMultiline: m[2] !== undefined && closerAfter(text, closer, from, searches) !== -1,
    tokenAt: (i) => (text.startsWith(closer, i) ? { kind: 'close', end: i + closer.length } : escapeAt(text, i)),
  };
}
