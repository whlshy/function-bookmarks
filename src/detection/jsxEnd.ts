import { afterAngles } from './angles';
import { endAt } from './bodyBrace';
import { MaskedText } from './maskedText';
import { allLetters } from './names';

const TAG_NAME_RE = allLetters(/<\/?[\w$.:-]*[ \t]*/y);
const BEFORE_ELEMENT_RE = allLetters(/(?:[(,=:[!&|?{};>]|(?<![\w$.])(?:return|yield|default|case|else|do|await))\s*$/);
const MAX_LOOK_BACK = 200;

export function startsElement(masked: string, at: number): boolean {
  return BEFORE_ELEMENT_RE.test(masked.slice(Math.max(0, at - MAX_LOOK_BACK), at));
}

function afterTag(source: MaskedText, open: number): { end: number; closesItself: boolean } | undefined {
  const { masked, closeOf } = source;
  const nameEnd = endAt(TAG_NAME_RE, masked, open)!;
  const attributes = masked[nameEnd] === '<' ? afterAngles(source, nameEnd) : nameEnd;
  for (let i = attributes ?? masked.length; i < masked.length; i++) {
    const c = masked[i];
    if (c === '{') {
      i = closeOf(i) ?? masked.length;
    } else if (c === '"' || c === "'") {
      i = masked.indexOf(c, i + 1);
      if (i === -1) {
        return undefined;
      }
    } else if (c === '>') {
      return { end: i + 1, closesItself: masked[i - 1] === '/' };
    } else if (c === '<' || c === ';' || c === '(') {
      return undefined;
    }
  }
  return undefined;
}

export function findJsxEnd(source: MaskedText, from: number): number | undefined {
  const { masked, closeOf } = source;
  let depth = 0;
  for (let i = from; i < masked.length; i++) {
    const c = masked[i];
    if (c === '{') {
      i = closeOf(i) ?? masked.length;
    }
    if (c !== '<') {
      continue;
    }
    const tag = afterTag(source, i);
    if (!tag) {
      return undefined;
    }
    if (masked[i + 1] === '/') {
      depth--;
    } else if (!tag.closesItself) {
      depth++;
    }
    if (depth <= 0) {
      return tag.end;
    }
    i = tag.end - 1;
  }
  return undefined;
}
