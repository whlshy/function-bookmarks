import { lineEndOffset } from '../lines';

const MAX_SHARED_DEPTH = 7;
export const SHARED_BRACES = '\\u0001-\\u0008';
export const OPEN_BRACE = `[{${SHARED_BRACES}]`;

export function sharedBrace(depth: number): string {
  return String.fromCharCode(1 + Math.min(depth, MAX_SHARED_DEPTH));
}

export function sharedDepth(ch: string | undefined): number | undefined {
  const depth = ch ? ch.charCodeAt(0) - 1 : -1;
  return depth >= 0 && depth <= MAX_SHARED_DEPTH ? depth : undefined;
}

export function opensBrace(ch: string | undefined): boolean {
  return ch === '{' || sharedDepth(ch) !== undefined;
}

export function escapeStep(text: string, j: number): number {
  if (text[j] !== '\\') {
    return 1;
  }
  return text[j + 1] === '\r' && text[j + 2] === '\n' ? 3 : 2;
}

export interface BlankedLineBreaks {
  strings: ReadonlySet<number>;
  comments: ReadonlySet<number>;
}

let lineBreaks: { strings: Set<number>; comments: Set<number> } | undefined;

export function withBlankedLineBreaks<T>(run: () => T): { result: T; lineBreaks: BlankedLineBreaks } {
  const outer = lineBreaks;
  const found = { strings: new Set<number>(), comments: new Set<number>() };
  lineBreaks = found;
  try {
    return { result: run(), lineBreaks: found };
  } finally {
    lineBreaks = outer;
  }
}

function blankInto(out: string[], text: string, from: number, to: number, found: Set<number> | undefined): void {
  for (let i = from; i < to; i++) {
    const ch = text[i];
    out[i] = ch === '\n' || ch === '\r' ? ch : ' ';
    if (ch === '\n') {
      found?.add(i);
    }
  }
}

export function blank(out: string[], text: string, from: number, to: number): void {
  blankInto(out, text, from, to, lineBreaks?.strings);
}

export function blankComment(out: string[], text: string, from: number, to: number): void {
  blankInto(out, text, from, to, lineBreaks?.comments);
}

export function nestedCommentEnd(text: string, start: number, open: string, close: string): number {
  let j = start + open.length;
  let depth = 1;
  while (j < text.length && depth > 0) {
    if (text.startsWith(open, j)) {
      depth++;
      j += open.length;
    } else if (text.startsWith(close, j)) {
      depth--;
      j += close.length;
    } else {
      j++;
    }
  }
  return j;
}

export function indexOfNext(re: RegExp, text: string, from: number): number | undefined {
  re.lastIndex = from;
  return re.exec(text)?.index;
}

export function slashCommentEnd(text: string, at: number, canNest = true): number | undefined {
  if (text[at] !== '/' || (text[at + 1] !== '/' && text[at + 1] !== '*')) {
    return undefined;
  }
  if (text[at + 1] === '/') {
    return lineEndOffset(text, at);
  }
  const close = text.indexOf('*/', at + 2);
  return canNest ? nestedCommentEnd(text, at, '/*', '*/') : close === -1 ? text.length : close + 2;
}

export function longBracket(text: string, at: number): { level: number; len: number } | undefined {
  const m = /^\[(=*)\[/.exec(text.slice(at, at + 40));
  return m ? { level: m[1].length, len: m[0].length } : undefined;
}
