import { lineEndOffset } from './lines';
import { withBlankedLineBreaks } from './mask/common';

export interface MaskedText {
  masked: string;
  isContinued(lineStart: number, blockStart: number): boolean;
  isInString(lineBreak: number): boolean;
  indentAt(lineStart: number): number;
  closeOf(openBracket: number): number | undefined;
}

interface Pair {
  open: number;
  close: number;
}

const BRACKET_RE = /[()[\]{}]/g;
const BACKSLASH = 92;
const CARRIAGE_RETURN = 13;

const CLOSED_BY: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

function bracketPairs(masked: string): Pair[] {
  const pairs: Pair[] = [];
  const opened: { at: number; closedBy: string }[] = [];
  const waiting: Record<string, number> = { ')': 0, ']': 0, '}': 0 };
  for (const { 0: bracket, index } of masked.matchAll(BRACKET_RE)) {
    const closedBy = CLOSED_BY[bracket];
    if (closedBy) {
      opened.push({ at: index, closedBy });
      waiting[closedBy]++;
      continue;
    }
    while (waiting[bracket] > 0) {
      const last = opened.pop()!;
      waiting[last.closedBy]--;
      if (last.closedBy === bracket) {
        pairs.push({ open: last.at, close: index });
        break;
      }
    }
  }
  return pairs.sort((x, y) => x.open - y.open);
}

function bracketsAroundLines(masked: string): Map<number, number> {
  const pairs = bracketPairs(masked);
  const innermost = new Map<number, number>();
  const around: Pair[] = [];
  const closeBefore = (offset: number) => {
    while (around.length && around[around.length - 1].close < offset) {
      around.pop();
    }
  };
  let next = 0;
  for (let start = masked.indexOf('\n') + 1; start > 0; start = masked.indexOf('\n', start) + 1) {
    for (; next < pairs.length && pairs[next].open < start; next++) {
      closeBefore(pairs[next].open);
      around.push(pairs[next]);
    }
    closeBefore(start);
    if (around.length) {
      innermost.set(start, around[around.length - 1].open);
    }
  }
  return innermost;
}

function matchingBrackets(masked: string): (open: number) => number | undefined {
  let closes: Map<number, number> | undefined;
  const findAll = () => {
    const found = new Map<number, number>();
    const braces: number[] = [];
    const others: number[] = [];
    for (const { 0: bracket, index } of masked.matchAll(BRACKET_RE)) {
      const opened = bracket === '{' || bracket === '}' ? braces : others;
      if (CLOSED_BY[bracket]) {
        opened.push(index);
        continue;
      }
      const open = opened.pop();
      if (open !== undefined) {
        found.set(open, index);
      }
    }
    return found;
  };
  return (open) => (closes ??= findAll()).get(open);
}

function indentWidth(text: string, lineStart: number): number {
  let width = 0;
  for (let i = lineStart; ; i++) {
    if (text[i] === ' ') {
      width++;
    } else if (text[i] === '\t') {
      width += 8 - (width % 8);
    } else {
      return width;
    }
  }
}

export function maskForRanges(text: string, mask: (text: string) => string, commentsCountAsIndent: boolean): MaskedText {
  const { result: masked, lineBreaks } = withBlankedLineBreaks(() => mask(text));
  let brackets: Map<number, number> | undefined;
  const indented = commentsCountAsIndent ? masked : text;
  return {
    masked,
    isContinued: (lineStart, blockStart) => {
      const lineBreak = lineStart - 1;
      const last = masked.charCodeAt(lineBreak - 1) === CARRIAGE_RETURN ? lineBreak - 2 : lineBreak - 1;
      if (lineBreaks.strings.has(lineBreak) || masked.charCodeAt(last) === BACKSLASH) {
        return true;
      }
      if (lineBreaks.comments.has(lineBreak) && masked.slice(lineStart, lineEndOffset(masked, lineStart)).trim() === '') {
        return true;
      }
      brackets ??= bracketsAroundLines(masked);
      return (brackets.get(lineStart) ?? -1) >= blockStart;
    },
    isInString: (lineBreak) => lineBreaks.strings.has(lineBreak),
    indentAt: (lineStart) => indentWidth(indented, lineStart),
    closeOf: matchingBrackets(masked),
  };
}

export function withMaskedText(source: MaskedText, masked: string): MaskedText {
  return { ...source, masked, closeOf: matchingBrackets(masked) };
}
