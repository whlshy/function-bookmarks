import { endAt, matchesAt } from './bodyBrace';
import { lineEndOffset } from './lines';
import { MaskedText } from './maskedText';
import { allLetters } from './names';

interface Line {
  start: number;
  end: number;
  indent: number;
  codeStart?: number;
  isDeclaration?: boolean;
}

interface Inside {
  lowestDeclaration: number;
  lowestMisfit: number;
}

interface Block {
  end: number;
  indent: number;
  endIndent: number;
  around?: number;
  isOneLine: boolean;
  inside: Inside;
}

export interface KeywordBlocks {
  open(at: number): void;
  close(at: number, end: number): void;
  endOf(open: number, statementStart: number, holdsDeclarations: boolean): number | undefined;
  lastEndOpenedIn(from: number, to: number): number | undefined;
}

const SPACES_RE = /[ \t]*/y;
const TO_NEXT_CODE_RE = /[^\n]*\s*/y;
const END_RE = allLetters(/end\b/y);
const FUNCTION_LINE_RE = allLetters(/[ \t]*(?:[\w.:]+(?:[ \t]*=[ \t]*|[ \t]+)){0,4}(?:def|defp|defmacrop?|function)(?!\w)/y);

function isBodyIndented({ masked, indentAt }: MaskedText, open: number, indent: number): boolean {
  const next = endAt(TO_NEXT_CODE_RE, masked, open)!;
  return indentAt(masked.lastIndexOf('\n', next - 1) + 1) > indent;
}

function isInFunctionLine({ masked }: MaskedText, at: number): boolean {
  return matchesAt(FUNCTION_LINE_RE, masked, masked.lastIndexOf('\n', at - 1) + 1);
}

function isBodyFlat({ masked, indentAt }: MaskedText, { end, endIndent }: Block): boolean {
  const lineStart = masked.lastIndexOf('\n', end - 1) + 1;
  let previous = lineStart - 1;
  while (previous > 0 && /\s/.test(masked[previous])) {
    previous--;
  }
  return masked.slice(lineStart, end).trim() === 'end' && indentAt(masked.lastIndexOf('\n', previous) + 1) <= endIndent;
}

function lineFinder({ masked, indentAt }: MaskedText): (at: number) => Line {
  let line: Line | undefined;
  return (at) => {
    if (!line || at > line.end) {
      const start = masked.lastIndexOf('\n', at - 1) + 1;
      line = { start, end: lineEndOffset(masked, at), indent: indentAt(start) };
    }
    return line;
  };
}

export function keywordBlocks(source: MaskedText, declaration: RegExp): KeywordBlocks {
  const { masked, indentAt } = source;
  const blocks = new Map<number, Block>();
  const opened: { at: number; line: Line; inside: Inside }[] = [];
  let hasExtraEnd = false;
  let firstDeeperAtTop = Infinity;
  let lastShallowerAtTop = -1;
  const lineOf = lineFinder(source);
  let afterLine: { end: number; next: number } | undefined;
  const nextCodeAfter = (at: number): number => {
    const end = lineEndOffset(masked, at);
    if (afterLine?.end !== end) {
      afterLine = { end, next: endAt(TO_NEXT_CODE_RE, masked, end)! };
    }
    return afterLine.next;
  };
  const endsElsewhere = (open: number, { end, endIndent, around: aroundAt }: Block, indent: number): boolean => {
    const around = aroundAt === undefined ? undefined : blocks.get(aroundAt);
    if (endIndent < indent) {
      return around ? around.indent === endIndent && around.endIndent !== endIndent : firstDeeperAtTop < open;
    }
    const next = nextCodeAfter(end);
    const nextIndent = next < masked.length ? indentAt(masked.lastIndexOf('\n', next - 1) + 1) : -1;
    if (!around) {
      return nextIndent > indent && lastShallowerAtTop > open;
    }
    const isAroundOff = around.endIndent !== around.indent || (around.indent === indent && isInFunctionLine(source, aroundAt!) && isBodyIndented(source, aroundAt!, indent));
    return isAroundOff && (nextIndent > indent || (nextIndent === indent && matchesAt(END_RE, masked, next)));
  };
  return {
    open: (at) => {
      opened.push({ at, line: lineOf(at), inside: { lowestDeclaration: Infinity, lowestMisfit: Infinity } });
    },
    close: (at, end) => {
      const block = opened.pop();
      if (!block) {
        hasExtraEnd = true;
        return;
      }
      const first = block.line;
      const last = lineOf(at);
      const around = opened[opened.length - 1];
      if (!around && first !== last) {
        firstDeeperAtTop = Math.min(firstDeeperAtTop, last.indent > first.indent ? block.at : Infinity);
        lastShallowerAtTop = Math.max(lastShallowerAtTop, last.indent < first.indent ? block.at : -1);
      }
      blocks.set(block.at, { end, indent: first.indent, endIndent: last.indent, around: around?.at, isOneLine: first === last, inside: block.inside });
      if (around) {
        first.isDeclaration ??= matchesAt(declaration, masked, first.start);
        last.codeStart ??= endAt(SPACES_RE, masked, last.start)!;
        const isMisfit = at === last.codeStart && last.indent < first.indent;
        const isDeclaredBelow = first !== around.line && first.isDeclaration;
        around.inside.lowestDeclaration = Math.min(around.inside.lowestDeclaration, block.inside.lowestDeclaration, isDeclaredBelow ? first.indent : Infinity);
        around.inside.lowestMisfit = Math.min(around.inside.lowestMisfit, block.inside.lowestMisfit, isMisfit ? last.indent : Infinity);
      }
    },
    endOf: (open, statementStart, holdsDeclarations) => {
      const block = blocks.get(open);
      const isBalanced = !hasExtraEnd && !opened.length;
      if (!block || block.isOneLine) {
        return block?.end;
      }
      const indent = indentAt(masked.lastIndexOf('\n', statementStart) + 1);
      if (isBalanced && block.endIndent <= indent && isBodyFlat(source, block)) {
        return block.end;
      }
      const isAligned = block.endIndent === indent || block.endIndent === block.indent;
      if (isBalanced && !isAligned && endsElsewhere(open, block, indent)) {
        return undefined;
      }
      if (isBalanced && holdsDeclarations) {
        return block.end;
      }
      const { lowestDeclaration, lowestMisfit } = block.inside;
      const swallowsNext = lowestDeclaration <= indent && (lowestMisfit <= indent || isBodyIndented(source, open, indent));
      return !swallowsNext && (isBalanced || isAligned) ? block.end : undefined;
    },
    lastEndOpenedIn: (from, to) => {
      let last = -1;
      for (let at = from; at < to; at++) {
        last = Math.max(last, blocks.get(at)?.end ?? -1);
      }
      return last === -1 ? undefined : last;
    },
  };
}

export function blockEndsOf(words: RegExp, declaration: RegExp): (source: MaskedText, open: number, statementStart: number, holdsDeclarations: boolean) => number | undefined {
  const known = new WeakMap<MaskedText, KeywordBlocks>();
  const findBlocks = (source: MaskedText) => {
    const blocks = keywordBlocks(source, declaration);
    for (const { 0: word, index } of source.masked.matchAll(words)) {
      if (word === 'end') {
        blocks.close(index, index + word.length);
      } else {
        blocks.open(index);
      }
    }
    return blocks;
  };
  return (source, open, statementStart, holdsDeclarations) => {
    const blocks = known.get(source) ?? findBlocks(source);
    known.set(source, blocks);
    return blocks.endOf(open, statementStart, holdsDeclarations);
  };
}
