import { MaskedText, openOf } from './maskedText';

const MAX_TYPE_LENGTH = 20_000;

export function afterAngles({ masked, closeOf }: MaskedText, from: number, maxLength = MAX_TYPE_LENGTH, hasShifts = false): number | undefined {
  let depth = 0;
  if (hasShifts && masked.startsWith('<<', from)) {
    return undefined;
  }
  for (let i = from; i < Math.min(masked.length, from + maxLength); i++) {
    const ch = masked[i];
    if (hasShifts && ch === '<' && masked[i + 1] === '<') {
      i++;
    } else if (ch === '<' && masked[i + 1] !== '=') {
      depth++;
    } else if (ch === '>' && masked[i - 1] !== '=' && masked[i - 1] !== '-') {
      depth--;
      if (depth === 0) {
        return i + 1;
      }
    } else if ('([{'.includes(ch)) {
      i = closeOf(i) ?? masked.length;
    } else if (';)]}'.includes(ch)) {
      return undefined;
    }
  }
  return undefined;
}

export function beforeAngles(source: MaskedText, close: number, maxLength = MAX_TYPE_LENGTH): number | undefined {
  const { masked } = source;
  let depth = 0;
  for (let i = close; i >= Math.max(0, close - maxLength); i--) {
    const ch = masked[i];
    if (ch === '>' && masked[i - 1] !== '=' && masked[i - 1] !== '-') {
      depth++;
    } else if (ch === '<' && --depth === 0) {
      return i;
    } else if (')]}'.includes(ch)) {
      i = openOf(source, i) ?? -1;
    } else if (';([{'.includes(ch)) {
      return undefined;
    }
  }
  return undefined;
}

export function anglesSkipper(source: MaskedText, maxLength: number, hasShifts = false): (open: number) => number {
  let unclosed = false;
  return (open) => {
    const end = unclosed ? undefined : afterAngles(source, open, maxLength, hasShifts);
    unclosed ||= end === undefined;
    return end ?? open + 1;
  };
}
