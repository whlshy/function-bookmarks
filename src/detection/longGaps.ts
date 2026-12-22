const LONGEST_KEPT = 200;
const SPACE = 32;
const TAB = 9;

export interface ShortenedText {
  text: string;
  toOriginal(offset: number): number;
  fromOriginal(offset: number): number;
}

interface Cut {
  from: number;
  to: number;
  shortened: number;
}

function lastCut(cuts: readonly Cut[], isBefore: (cut: Cut) => boolean): Cut | undefined {
  let lo = 0;
  let hi = cuts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (isBefore(cuts[mid])) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return cuts[lo - 1];
}

function isGap(text: string, at: number): boolean {
  const code = text.charCodeAt(at);
  return code === SPACE || code === TAB;
}

function longGaps(text: string): { from: number; to: number }[] {
  const found: { from: number; to: number }[] = [];
  for (let at = LONGEST_KEPT; at < text.length; at += LONGEST_KEPT) {
    if (!isGap(text, at)) {
      continue;
    }
    let from = at;
    while (from > 0 && isGap(text, from - 1)) {
      from--;
    }
    let to = at + 1;
    while (isGap(text, to)) {
      to++;
    }
    if (to - from > LONGEST_KEPT) {
      found.push({ from, to });
    }
    at = to;
  }
  return found;
}

export function shortenLongGaps(original: string): ShortenedText {
  const cuts: Cut[] = [];
  const parts: string[] = [];
  let kept = 0;
  let length = 0;
  for (const gap of longGaps(original)) {
    const from = gap.from + LONGEST_KEPT;
    parts.push(original.slice(kept, from));
    length += from - kept;
    kept = gap.to;
    cuts.push({ from, to: kept, shortened: length });
  }
  if (!cuts.length) {
    const same = (offset: number) => offset;
    return { text: original, toOriginal: same, fromOriginal: same };
  }
  parts.push(original.slice(kept));
  return {
    text: parts.join(''),
    toOriginal: (offset) => {
      const cut = lastCut(cuts, (c) => c.shortened <= offset);
      return cut ? cut.to + offset - cut.shortened : offset;
    },
    fromOriginal: (offset) => {
      const cut = lastCut(cuts, (c) => c.from <= offset);
      return cut ? cut.shortened + Math.max(0, offset - cut.to) : offset;
    },
  };
}
