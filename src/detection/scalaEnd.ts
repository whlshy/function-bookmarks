import { lineEndOffset } from './lines';
import { MaskedText } from './maskedText';
import { allLetters } from './names';
import { Token, tokenAt } from './scalaTokens';

type State = 'value' | 'infix' | 'returned' | 'unfinished' | 'indentable' | 'condition';

interface NextLine {
  start: number;
  token: Token;
  isDeeper: boolean;
  isLevel: boolean;
  follows: boolean;
}

const TYPE_HEADER_RE = allLetters(/(?:^|\s)(?:class|object|trait|enum)\s+(?:`[^`]*`|\S+)$/);
const DEF_HEADER_RE = allLetters(/(?:^|\s)def\s/);
const OBJECT_HEADER_RE = allLetters(/(?:^|\s)object\s+(?:`[^`]*`|\S+)$/);
const NAME_RE = allLetters(/(?:^|\s)(?:def|class|object|trait|enum)\s+(?<name>`[^`]*`|[\w$]+(?:(?<=_)[^\s\w([]+)?|[^\s\w([]+)/);
const END_MARKER_RE = allLetters(/^[ \t]*end[ \t]+(?<name>`[^`\n]*`|[^\s`]+)[ \t\r]*$/);
const CASE_LINE_RE = allLetters(/^[ \t]*case\b(?!\s+(?:class|object)\b)/);
const ONLY_SEMICOLONS_RE = /^[;\s]+$/;
const INNER_MARKERS = new Set(['if', 'while', 'for', 'match', 'try', 'new']);
const DECLARATIONS = 'def val var class object trait type import package case private protected override final implicit lazy sealed abstract given export'.split(' ');
const ONLY_AFTER_CODE = new Set('extends with derives match then else do yield catch finally forSome'.split(' '));
const NOT_AN_EXPRESSION = new Set([...DECLARATIONS, ...ONLY_AFTER_CODE]);
const PREFIX_OPERATORS = new Set(['+', '-', '!', '~']);
const SEPARATORS = new Set(['=', '=>', '?=>', '<-', '<:', '>:', '<%', ':', '#']);
const OPENS_BLOCK = new Set(['=', '=>', '?=>', '<-']);
const MAX_NAME_SCAN = 300;

function nextLineAfter(source: MaskedText, lineBreak: number, base: number): NextLine | undefined {
  const { masked, indentAt, isBlank } = source;
  let follows = true;
  for (let start = lineBreak + 1; start < masked.length; start = lineEndOffset(masked, start) + 1) {
    const token = tokenAt(source, start);
    if (token.kind !== 'line break' && token.kind !== 'end') {
      return { start, token, isDeeper: indentAt(start) > base, isLevel: indentAt(start) === base, follows };
    }
    follows &&= !isBlank(start);
  }
  return undefined;
}

function blockEnd({ masked, isContinued }: MaskedText, first: number, belongs: (lineStart: number) => boolean): number {
  let end = first;
  for (let start = first; start < masked.length; start = lineEndOffset(masked, start) + 1) {
    const lineEnd = lineEndOffset(masked, start);
    if (masked.slice(start, lineEnd).trim() === '') {
      continue;
    }
    if (start !== first && !isContinued(start, first) && !belongs(start)) {
      break;
    }
    end = lineEnd;
  }
  return end;
}

function isLeadingOperator(source: MaskedText, { kind, text, to }: Token): boolean {
  const isOperator = (kind === 'operator' && !text.startsWith('@')) || (kind === 'word' && text[0] === '`');
  return isOperator && ' \t'.includes(source.masked[to]) && !['line break', 'end'].includes(tokenAt(source, to).kind);
}

function startsExpression({ kind, text }: Token): boolean {
  return kind !== 'close' && text !== '.' && text !== '@' && !SEPARATORS.has(text) && !NOT_AN_EXPRESSION.has(text);
}

function linesInside(source: MaskedText, first: number, base: number): (lineStart: number) => boolean {
  const { indentAt } = source;
  const width = indentAt(first);
  return (lineStart) => {
    const indent = indentAt(lineStart);
    return indent >= width || (indent > base && continuesLine(source, tokenAt(source, lineStart)));
  };
}

function continuesLine(source: MaskedText, token: Token): boolean {
  return token.kind === 'close' || token.text === '.' || SEPARATORS.has(token.text) || ONLY_AFTER_CODE.has(token.text) || isLeadingOperator(source, token);
}

function codeAfter(source: MaskedText, at: number, base: number): Token | undefined {
  const token = tokenAt(source, at);
  return token.kind === 'line break' ? nextLineAfter(source, token.from, base)?.token : token;
}

class Expression {
  end: number;
  hasBlock = false;
  private state: State = 'indentable';
  private conditionExpected = false;
  private casesExpected = false;
  private inPattern = false;
  private takesBlock = true;
  private ifs = 0;
  private loops = 0;
  private tries = 0;

  constructor(private readonly source: MaskedText, private readonly base: number, private at: number) {
    this.end = at;
    while (this.advance()) {
      continue;
    }
  }

  private advance(): boolean {
    const token = tokenAt(this.source, this.at);
    if (token.kind === 'line break') {
      return this.crossLine(token.from);
    }
    if (token.kind === 'end' || token.kind === 'close') {
      return false;
    }
    const to = token.kind === 'open' ? this.readBracket(token) : this.read(token);
    if (to === undefined) {
      return false;
    }
    this.at = this.end = to;
    return true;
  }

  private readBracket({ text, from }: Token): number | undefined {
    const close = this.source.closeOf(from);
    if (close === undefined) {
      this.end = text === '{' ? this.source.masked.length : lineEndOffset(this.source.masked, from);
      return undefined;
    }
    this.takesBlock = text !== '{' || this.state === 'value';
    if (text !== '[') {
      this.state = this.conditionExpected ? 'condition' : 'value';
      this.conditionExpected = false;
    }
    return close + 1;
  }

  private read(token: Token): number {
    this.takesBlock = true;
    if (token.kind === 'value') {
      this.state = 'value';
    } else if (token.kind === 'word') {
      this.state = this.source.masked[token.from - 1] === '.' && token.text !== 'match' ? 'value' : this.afterWord(token.text);
    } else {
      this.state = this.afterSymbol(token);
    }
    this.conditionExpected &&= token.text === 'if' || token.text === 'while' || token.text === 'for';
    return token.to;
  }

  private afterWord(word: string): State {
    this.casesExpected = word === 'match' || word === 'catch';
    switch (word) {
      case 'if':
        this.ifs += this.inPattern ? 0 : 1;
        this.conditionExpected = !this.inPattern;
        return 'indentable';
      case 'while':
      case 'for':
        this.loops++;
        this.conditionExpected = true;
        return 'indentable';
      case 'else':
        this.ifs--;
        return 'indentable';
      case 'yield':
        this.loops--;
        return 'indentable';
      case 'try':
        this.tries++;
        return 'indentable';
      case 'case':
        this.inPattern = true;
        return 'unfinished';
      case 'then':
      case 'do':
      case 'finally':
      case 'catch':
      case 'match':
      case 'throw':
        return 'indentable';
      case 'return':
        return 'returned';
      case 'new':
      case 'with':
      case 'macro':
      case 'inline':
        return 'unfinished';
      default:
        return this.state === 'value' && word !== '_' ? 'infix' : 'value';
    }
  }

  private afterSymbol({ kind, text, to }: Token): State {
    if (OPENS_BLOCK.has(text)) {
      this.inPattern &&= text !== '=>';
      return 'indentable';
    }
    if (text === ':') {
      return tokenAt(this.source, to).kind === 'line break' ? 'indentable' : 'unfinished';
    }
    if (kind !== 'operator' || text === '@' || text === '#') {
      return 'unfinished';
    }
    if (this.state === 'value') {
      return 'infix';
    }
    const isCondition = this.state === 'condition' && text !== '???';
    return isCondition || PREFIX_OPERATORS.has(text) ? 'unfinished' : 'value';
  }

  private crossLine(lineBreak: number): boolean {
    const next = nextLineAfter(this.source, lineBreak, this.base);
    if (!next) {
      return false;
    }
    if (this.state === 'indentable' || this.state === 'condition') {
      const belongs = this.linesOfBlock(next);
      if (belongs) {
        this.at = this.end = blockEnd(this.source, next.start, belongs);
        this.takesBlock = false;
        this.hasBlock = true;
        this.state = 'value';
        return true;
      }
    }
    if (!this.continuesOn(next)) {
      return false;
    }
    this.at = next.start;
    return true;
  }

  private linesOfBlock({ start, isDeeper, isLevel }: NextLine): ((lineStart: number) => boolean) | undefined {
    const { masked, indentAt } = this.source;
    if (isDeeper) {
      return linesInside(this.source, start, this.base);
    }
    const isCase = (lineStart: number) => CASE_LINE_RE.test(masked.slice(lineStart, lineEndOffset(masked, lineStart)));
    return this.casesExpected && isLevel && isCase(start) ? (lineStart) => indentAt(lineStart) > this.base || (indentAt(lineStart) === this.base && isCase(lineStart)) : undefined;
  }

  private continuesOn({ token, follows }: NextLine): boolean {
    switch (this.state) {
      case 'indentable':
      case 'condition':
      case 'unfinished':
        return startsExpression(token) || isLeadingOperator(this.source, token);
      case 'returned':
        return false;
      case 'infix':
        if (follows && startsExpression(token)) {
          return true;
        }
    }
    return this.belongsAfterValue(token) || (follows && ((token.text === '{' && this.takesBlock) || isLeadingOperator(this.source, token)));
  }

  private belongsAfterValue({ kind, text }: Token): boolean {
    switch (text) {
      case 'else':
      case 'then':
        return this.ifs > 0;
      case 'yield':
      case 'do':
        return this.loops > 0;
      case 'catch':
      case 'finally':
        return this.tries > 0;
      case 'match':
      case 'with':
      case '.':
        return true;
      default:
        return kind === 'operator' && SEPARATORS.has(text);
    }
  }
}

function definitionEnd(source: MaskedText, base: number, from: number): { end: number; hasBlock: boolean } {
  const { masked, closeOf } = source;
  let at = from;
  let end = from;
  let hasType = false;
  let isUnfinished = false;
  for (;;) {
    const token = tokenAt(source, at);
    if (token.text === '=') {
      return new Expression(source, base, token.to);
    }
    if (token.kind === 'end' || token.kind === 'close') {
      return { end, hasBlock: false };
    }
    if (token.kind === 'line break') {
      const next = nextLineAfter(source, token.from, base);
      if (!next || !continuesHeader(source, next, hasType, isUnfinished)) {
        return { end, hasBlock: false };
      }
      at = next.start;
      continue;
    }
    const close = token.kind === 'open' ? closeOf(token.from) : token.to - 1;
    if (close === undefined) {
      return { end: token.text === '{' ? masked.length : lineEndOffset(masked, token.from), hasBlock: false };
    }
    at = end = close + 1;
    if (token.text === '{' && !hasType) {
      return { end, hasBlock: false };
    }
    hasType ||= token.text === ':';
    isUnfinished = (token.kind === 'operator' && (!isUnfinished || SEPARATORS.has(token.text))) || token.text === '.' || token.text === 'with';
  }
}

function continuesHeader(source: MaskedText, { token, follows }: NextLine, hasType: boolean, isUnfinished: boolean): boolean {
  if (token.kind === 'operator' && SEPARATORS.has(token.text)) {
    return true;
  }
  if (!hasType) {
    return follows && token.kind === 'open';
  }
  if (isUnfinished) {
    return startsExpression(token);
  }
  return token.text === '.' || token.text === 'with' || (follows && (token.text === '{' || isLeadingOperator(source, token)));
}

const AFTER_TYPE_NAME = new Set(['extends', 'with', 'derives', 'uses']);

function typeEnd(source: MaskedText, base: number, from: number, takesParameters: boolean): number {
  const { masked, closeOf } = source;
  let at = from;
  let end = from;
  let isUnfinished = false;
  let opens = takesParameters ? '([{' : '{';
  for (;;) {
    const token = tokenAt(source, at);
    if (token.kind === 'end' || (token.kind === 'close' && token.text !== ',')) {
      return end;
    }
    if (token.kind === 'line break') {
      const next = nextLineAfter(source, token.from, base);
      const continues = next && ((isUnfinished && startsExpression(next.token)) || AFTER_TYPE_NAME.has(next.token.text) || ',:'.includes(next.token.text) || (next.follows && opens.includes(next.token.text)));
      if (!continues) {
        return end;
      }
      at = next.start;
      continue;
    }
    const close = token.kind === 'open' ? closeOf(token.from) : token.to - 1;
    if (close === undefined) {
      return token.text === '{' ? masked.length : lineEndOffset(masked, token.from);
    }
    at = end = close + 1;
    if (token.text === '{' && codeAfter(source, end, base)?.text !== 'with') {
      return end;
    }
    const lineBreak = token.text === ':' ? tokenAt(source, end) : undefined;
    if (lineBreak?.kind === 'line break') {
      const next = nextLineAfter(source, lineBreak.from, base);
      return next?.isDeeper ? blockEnd(source, next.start, linesInside(source, next.start, base)) : end;
    }
    opens = AFTER_TYPE_NAME.has(token.text) ? '{' : opens;
    isUnfinished = (token.kind === 'operator' && !isUnfinished) || token.text === ',' || AFTER_TYPE_NAME.has(token.text);
  }
}

function markerAfter(source: MaskedText, base: number, end: number, isWanted: (name: string) => boolean): number | undefined {
  const { masked } = source;
  const lineBreak = lineEndOffset(masked, end);
  let next = nextLineAfter(source, lineBreak, base);
  while (next && ONLY_SEMICOLONS_RE.test(masked.slice(next.start, lineEndOffset(masked, next.start)))) {
    next = nextLineAfter(source, lineEndOffset(masked, next.start), base);
  }
  if (!(next?.isLevel || next?.isDeeper) || masked.slice(end, lineBreak).trim() !== '') {
    return undefined;
  }
  const lineEnd = lineEndOffset(masked, next.start);
  const name = END_MARKER_RE.exec(masked.slice(next.start, lineEnd))?.groups?.name;
  return name !== undefined && isWanted(name) ? lineEnd : undefined;
}

export function scalaEnd(source: MaskedText, start: number, matchEnd: number): number | undefined {
  const { masked, indentAt, closeOf } = source;
  const base = indentAt(masked.lastIndexOf('\n', start) + 1);
  const header = masked.slice(Math.max(start, matchEnd - MAX_NAME_SCAN), matchEnd);
  const from = header.endsWith('(') ? (closeOf(matchEnd - 1) ?? matchEnd - 1) + 1 : matchEnd;
  const named = NAME_RE.exec(header);
  const ownName = named?.groups?.name;
  const isOwn = (name: string) => name === ownName || (name[0] === '`' && ownName?.[0] === '`');
  if (TYPE_HEADER_RE.test(header)) {
    const end = typeEnd(source, base, from, !OBJECT_HEADER_RE.test(header));
    return markerAfter(source, base, end, isOwn) ?? end;
  }
  if (!DEF_HEADER_RE.test(header)) {
    return undefined;
  }
  const afterName = named ? header.slice(named.index + named[0].length) : '';
  const { end, hasBlock } = afterName.trimEnd().endsWith('=') ? new Expression(source, base, from) : definitionEnd(source, base, from);
  const inner = (hasBlock ? markerAfter(source, base, end, (name) => INNER_MARKERS.has(name)) : undefined) ?? end;
  return markerAfter(source, base, inner, isOwn) ?? inner;
}
