import { lineEndOffset } from './lines';
import { SHARED_BRACES, sharedDepth, withBlankedLineBreaks } from './mask/common';

export interface MaskedText {
  masked: string;
  isContinued(lineStart: number, blockStart: number): boolean;
  isInString(lineBreak: number): boolean;
  indentAt(lineStart: number): number;
  isBlank(lineStart: number): boolean;
  closeOf(openBracket: number): number | undefined;
  openAround(offset: number): number | undefined;
  strayCloseAfter(offset: number): number | undefined;
}

export function openOf({ openAround, closeOf }: MaskedText, close: number): number | undefined {
  const open = openAround(close);
  return open !== undefined && closeOf(open) === close ? open : undefined;
}

interface Pair {
  open: number;
  close: number;
}

const OTHER_SPACES_RE = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]/g;
const INDENT_SPACES: ReadonlySet<string> = new Set('\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u202f\u205f\u3000');
const BRACKET_RE = new RegExp(`[()[\\]{}${SHARED_BRACES}]`, 'g');
const BACKSLASH = 92;
const CARRIAGE_RETURN = 13;

const CLOSED_BY: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

function bracketPairs(masked: string): { pairs: Pair[]; unclosedBraces: Pair[] } {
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
  const unclosedBraces = opened.filter((o) => o.closedBy === '}').map((o) => ({ open: o.at, close: masked.length }));
  return { pairs: pairs.sort((x, y) => x.open - y.open), unclosedBraces };
}

function bracketsAroundLines(masked: string): Map<number, number> {
  const { pairs } = bracketPairs(masked);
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

export function firstIndexFrom(inOrder: readonly number[], offset: number): number {
  let low = 0;
  let high = inOrder.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (inOrder[middle] < offset) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

function openBracketsAround(masked: string): (offset: number) => number | undefined {
  let changes: { at: number; inside: number | undefined }[] | undefined;
  const findAll = () => {
    const { pairs, unclosedBraces } = bracketPairs(masked);
    const events = [...pairs, ...unclosedBraces].flatMap(({ open, close }) => [{ at: open, open }, { at: close, open: undefined }]);
    const around: number[] = [];
    return events.sort((x, y) => x.at - y.at).map(({ at, open }) => {
      if (open === undefined) {
        around.pop();
      } else {
        around.push(open);
      }
      return { at, inside: around[around.length - 1] as number | undefined };
    });
  };
  return (offset) => {
    changes ??= findAll();
    let lo = 0;
    let hi = changes.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (changes[mid].at < offset) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo === 0 ? undefined : changes[lo - 1].inside;
  };
}

function matchingBrackets(masked: string): Pick<MaskedText, 'closeOf' | 'strayCloseAfter'> {
  let known: { closes: Map<number, number>; strays: number[] } | undefined;
  const findAll = () => {
    const found = new Map<number, number>();
    const strays: number[] = [];
    const opened: Record<string, number[]> = { ')': [], ']': [], '}': [] };
    const shared: [brace: number, sharedWith: number | undefined][] = [];
    for (const { 0: bracket, index } of masked.matchAll(BRACKET_RE)) {
      const depth = sharedDepth(bracket);
      if (depth !== undefined) {
        const braces = opened['}'];
        shared.push([index, braces[Math.max(0, braces.length - 1 - depth)]]);
        continue;
      }
      const closedBy = CLOSED_BY[bracket];
      if (closedBy) {
        opened[closedBy].push(index);
        continue;
      }
      const open = opened[bracket].pop();
      if (open !== undefined) {
        found.set(open, index);
      } else if (bracket === '}') {
        strays.push(index);
      }
    }
    for (const [brace, sharedWith] of shared) {
      const close = sharedWith === undefined ? undefined : found.get(sharedWith);
      if (close !== undefined) {
        found.set(brace, close);
      }
    }
    return { closes: found, strays };
  };
  return {
    closeOf: (open) => (known ??= findAll()).closes.get(open),
    strayCloseAfter: (offset) => {
      const { strays } = (known ??= findAll());
      return strays[firstIndexFrom(strays, offset)];
    },
  };
}

function indentWidth(text: string, lineStart: number): number {
  let width = 0;
  for (let i = lineStart; ; i++) {
    if (text[i] === ' ' || (text[i] > '~' && INDENT_SPACES.has(text[i]))) {
      width++;
    } else if (text[i] === '\t') {
      width += 8 - (width % 8);
    } else {
      return width;
    }
  }
}

export function maskForRanges(text: string, mask: (text: string) => string, commentsCountAsIndent: boolean): MaskedText {
  const { result, lineBreaks } = withBlankedLineBreaks(() => mask(text));
  const masked = result.replace(OTHER_SPACES_RE, ' ');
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
    isBlank: (lineStart) => !lineBreaks.comments.has(lineStart - 1) && text.slice(lineStart, lineEndOffset(text, lineStart)).trim() === '',
    ...matchingBrackets(masked),
    openAround: openBracketsAround(masked),
  };
}

export function withMaskedText(source: MaskedText, masked: string): MaskedText {
  return { ...source, masked, ...matchingBrackets(masked), openAround: openBracketsAround(masked) };
}
