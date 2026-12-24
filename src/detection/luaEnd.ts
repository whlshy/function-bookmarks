import { blockEndsOf } from './keywordBlocks';
import { MaskedText } from './maskedText';
import { allLetters } from './names';
import { BodyLocation } from './types';

const FUNCTION_RE = allLetters(/\bfunction\b/);

const DECLARATION_RE = allLetters(/[ \t]*(?:local[ \t]+)?(?:[\w.]+[ \t]*(?:<\w+>[ \t]*)?=[ \t]*)?function\b/y);

const blockEnd = blockEndsOf(allLetters(/\b(?:function|if|do|end)\b/g), DECLARATION_RE);

export function luaBody(source: MaskedText, { start, end }: { start: number; end: number }): BodyLocation {
  const keyword = FUNCTION_RE.exec(source.masked.slice(start, end));
  const found = keyword ? blockEnd(source, start + keyword.index, start, false) : undefined;
  return found === undefined ? end : { end: found };
}
