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

export function longBracket(text: string, at: number): { level: number; len: number } | undefined {
  const m = /^\[(=*)\[/.exec(text.slice(at, at + 40));
  return m ? { level: m[1].length, len: m[0].length } : undefined;
}
