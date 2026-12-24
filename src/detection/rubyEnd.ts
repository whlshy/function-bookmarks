import { endAt } from './bodyBrace';
import { KeywordBlocks, keywordBlocks } from './keywordBlocks';
import { lineEndOffset } from './lines';
import { MaskedText } from './maskedText';
import { allLetters } from './names';
import { RUBY_METHOD } from './rubyNames';

const WORD_RE = allLetters(/(?<![\w@$.:])(?:def|class|module|begin|do|case|if|unless|while|until|for|end)(?![\w?!]|:(?!:))/g);
const METHOD_RE = new RegExp(String.raw`[ \t]+${RUBY_METHOD}`, 'y');
const DECLARATION_LINE_RE = allLetters(/[ \t]*(?:\w+[ \t]+){0,4}(?:def|class|module)(?=[ \t])/y);
const DECLARED_RE = allLetters(/(?<![\w@$.:])(?:def|class|module)(?=[ \t])/);
const LAST_WORD_RE = allLetters(/(?<![\w@$.:])[a-z]+$/);
const CONTINUES_RE = allLetters(/(?:[-+*/%&|^=<>,.([{\\]|(?<![\w@$.:])(?:and|or|not))$/);
const AFTER_VALUE_RE = allLetters(/[\w)\]}"?!]$/);
const BLANKS_RE = /[ \t]*/y;
const ENDLESS_RE = /[ \t]*=(?![=~>])/y;
const WORDS_BEFORE_VALUE = new Set(['and', 'or', 'not', 'if', 'elsif', 'else', 'unless', 'while', 'until', 'when', 'case', 'in', 'then', 'do', 'begin', 'ensure']);
const MODIFIERS = new Set(['if', 'unless', 'while', 'until']);
const LOOPS = new Set(['while', 'until', 'for']);
const MAX_LOOK_BACK = 200;
const MAX_CONDITION = 2000;

function lineBefore(masked: string, at: number): string {
  return masked.slice(Math.max(masked.lastIndexOf('\n', at - 1) + 1, at - MAX_LOOK_BACK), at).trimEnd();
}

function followsValue(masked: string, at: number): boolean {
  let before = lineBefore(masked, at);
  if (!before) {
    const previous = lineBefore(masked, Math.max(0, masked.lastIndexOf('\n', at - 1)));
    if (!previous.endsWith('\\')) {
      return false;
    }
    before = previous.slice(0, -1).trimEnd();
  }
  const word = LAST_WORD_RE.exec(before)?.[0];
  return word !== undefined ? !WORDS_BEFORE_VALUE.has(word) : AFTER_VALUE_RE.test(before);
}

function endlessValueStart({ masked, closeOf }: MaskedText, nameEnd: number): number | undefined {
  const next = endAt(BLANKS_RE, masked, nameEnd)!;
  const close = masked[next] === '(' ? closeOf(next) : undefined;
  return endAt(ENDLESS_RE, masked, close === undefined ? nameEnd : close + 1);
}

function isEndless(source: MaskedText, nameEnd: number): boolean {
  return endlessValueStart(source, nameEnd) !== undefined;
}

function conditionEnd(masked: string, from: number): number {
  let end = lineEndOffset(masked, from);
  while (end < masked.length && end - from < MAX_CONDITION && CONTINUES_RE.test(lineBefore(masked, end))) {
    end = lineEndOffset(masked, end + 1);
  }
  return end;
}

function findBlocks(source: MaskedText): KeywordBlocks {
  const { masked } = source;
  const found = keywordBlocks(source, DECLARATION_LINE_RE);
  let loopDoBefore = 0;
  WORD_RE.lastIndex = 0;
  for (let m = WORD_RE.exec(masked); m; m = WORD_RE.exec(masked)) {
    const word = m[0];
    const { lastIndex } = WORD_RE;
    if (word === 'end') {
      found.close(m.index, lastIndex);
    } else if (word === 'do' && m.index < loopDoBefore) {
      loopDoBefore = 0;
    } else if (word === 'def') {
      METHOD_RE.lastIndex = lastIndex;
      WORD_RE.lastIndex = METHOD_RE.test(masked) ? METHOD_RE.lastIndex : lastIndex;
      if (!isEndless(source, WORD_RE.lastIndex)) {
        found.open(m.index);
      }
    } else if (!MODIFIERS.has(word) || !followsValue(masked, m.index)) {
      found.open(m.index);
      loopDoBefore = LOOPS.has(word) ? conditionEnd(masked, lastIndex) : loopDoBefore;
    }
  }
  return found;
}

const blocks = new WeakMap<MaskedText, KeywordBlocks>();

function blocksOf(source: MaskedText): KeywordBlocks {
  let found = blocks.get(source);
  if (!found) {
    found = findBlocks(source);
    blocks.set(source, found);
  }
  return found;
}

export function rubyEnd(source: MaskedText, matchStart: number, nameEnd: number): number | { expressionEnd: number } | undefined {
  const { masked } = source;
  const declared = DECLARED_RE.exec(masked.slice(matchStart, nameEnd));
  if (!declared) {
    return undefined;
  }
  if (declared[0] === 'def' && isEndless(source, nameEnd)) {
    let from = endlessValueStart(source, nameEnd)!;
    let lineEnd = lineEndOffset(masked, from);
    for (let end = blocksOf(source).lastEndOpenedIn(from, lineEnd); end !== undefined && end > lineEnd; end = blocksOf(source).lastEndOpenedIn(from, lineEnd)) {
      from = end;
      lineEnd = lineEndOffset(masked, end);
    }
    return { expressionEnd: lineEnd };
  }
  return blocksOf(source).endOf(matchStart + declared.index, matchStart, declared[0] !== 'def');
}
