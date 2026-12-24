import { endAt, matchesAt } from './bodyBrace';
import { annotationEnd, annotationNameEnd, headerEnd, HeaderStyle, nextCodeAt, typeArgumentsEnd } from './headerEnd';
import { ARGUMENTS, TYPE_ARGUMENTS } from './languages/fragments';
import { lineEndOffset } from './lines';
import { MaskedText } from './maskedText';
import { allLetters, withAllLetters } from './names';

export const KOTLIN_MODIFIERS =
  'public|private|protected|internal|override|open|abstract|final|sealed|suspend|inline|operator|infix|tailrec|external|actual|expect|data|enum|annotation|inner|value|companion|const|lateinit';
const ANNOTATION = String.raw`@(?:[\w.:]|\x60[^\x60\n]*\x60)+(?:${TYPE_ARGUMENTS}(?:${ARGUMENTS})?\s*|${ARGUMENTS}\s*|\s+)`;
const TYPE_CONTINUES_AFTER_RE = allLetters(/(?:->|[:,&.]|\b(?:by|where|suspend|constructor))$/);
const TYPE_CONTINUES_WITH_RE = new RegExp(
  withAllLetters(String.raw`[{(<:,.&]|->|(?:by|where)\b|(?:(?:public|private|protected|internal|expect|actual)\s+|${ANNOTATION})*constructor\b`),
  'y',
);
const OBJECT_CONTINUES_WITH_RE = allLetters(/[{(<:,.&]|->|(?:by|where)\b/y);
const FUNCTION_CONTINUES_AFTER_RE = allLetters(/(?:->|[:,&.]|\b(?:where|suspend))$/);
const FUNCTION_CONTINUES_WITH_RE = allLetters(/[{(<:,.&=]|->|where\b/y);
const NAMED_OBJECT_RE = allLetters(/\bobject\s+(?:\w+|`[^`\n]*`)$/);
const CLASS_HEADER_BEFORE_RE = new RegExp(withAllLetters(String.raw`\bclass\s+(?:\w+|\x60[^\x60\n]*\x60)(?:\s*${TYPE_ARGUMENTS})?\s*(?:${ANNOTATION}|(?:public|private|protected|internal|expect|actual)\s+)*$`));
const MAX_LOOK_BACK = 1000;
const BY_RE = allLetters(/\bby\b/y);
const WHERE_RE = allLetters(/where\b/y);

const WORD_RE = allLetters(/[A-Za-z_]\w*/y);
const NUMBER_RE = /\d\w*(?:\.\d\w*)?/y;
const SPACES_RE = /\s*/y;
const BLANKS_RE = /[ \t\r]*/y;
const VALUE_CONTINUES_RE = allLetters(/\.(?!\.)|\?[.:]|&&|\|\||(?:as|else)\b/y);
const HANDLER_RE = allLetters(/(?:catch|finally)\b/y);
const ELSE_RE = allLetters(/\s*else\b/y);
const ANONYMOUS_FUNCTION_RE = allLetters(/\s*fun\b/y);
const NEXT_DECLARATION_RE = new RegExp(
  withAllLetters(
    String.raw`[)\]}]|(?:${ANNOTATION}|(?:${KOTLIN_MODIFIERS})[ \t]+)*(?:(?:class|interface|typealias|val|var)\b|object\s+[A-Za-z_\x60]|fun(?:\s*<|\s+[A-Za-z_\x60])(?![^\n(=]*\.[ \t]*\())`,
  ),
  'y',
);
const OPERATOR_RE = /[-+*/%=<>&|^~!:?.#\\]+/y;
const POSTFIX_RE = /\+\+|--|!!(?!=)/y;
const TYPE_TEST_RE = allLetters(/(?:as\b\??|!?is\b)/y);
const CONTAINS_RE = allLetters(/!in\b/y);
const ONLY_TYPES_RE = allLetters(/^(?:[\w\s<>.,?*()@:`]|->|(?<!&)&(?!&))+$/);
const AFTER_TYPE_ARGUMENTS_RE = /[ \t\r]*(?:[([{.?:,;)\]}>\n]|$)/y;
const TYPE_PREFIX_RE = allLetters(/\s*(?:(?:suspend\b|@[\w.]+)\s*)*/y);
const TYPE_NAME_RE = allLetters(/\.?(?:[A-Za-z_]\w*|`[^`\n]*`)/y);
const NULLABLE_RE = /\?+(?![.:])/y;
const TYPE_GOES_ON_RE = /\s*(?:->|&(?!&))|\.(?=\()/y;

const MAX_NESTED = 50;
const TAKES_CONDITION = new Set(['if', 'when', 'catch', 'while', 'for']);
const TAKES_VALUE = new Set(['else', 'try', 'finally', 'throw', 'do']);
const LEAVES = new Set(['return', 'break', 'continue']);

function quotedEnd({ masked, isInString }: MaskedText, open: number): number {
  let i = open + 1;
  while (i < masked.length && (masked[i] === '\n' ? isInString(i) : ' \r'.includes(masked[i]))) {
    i++;
  }
  return masked[i] === masked[open] ? i + 1 : i;
}

class ValueReader {
  private expectsValue = true;
  private isTrying = false;
  private mayTakeLambda = false;
  private codeEnd: number;

  constructor(private readonly source: MaskedText, private readonly from: number, private readonly depth: number, private readonly isDelegate = false) {
    this.codeEnd = from;
  }

  end(): number {
    const { masked } = this.source;
    let i = this.from;
    while (i < masked.length) {
      const ch = masked[i];
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '$') {
        i++;
        continue;
      }
      if (ch === '\n') {
        const next = this.nextLine(i);
        if (next === undefined) {
          return this.expectsValue ? lineEndOffset(masked, this.codeEnd) : i;
        }
        i = next;
        continue;
      }
      if (')]},'.includes(ch) || (ch === ';' && !matchesAt(ELSE_RE, masked, i + 1)) || (this.isDelegate && !this.expectsValue && (ch === '{' || matchesAt(WHERE_RE, masked, i)))) {
        return i;
      }
      if (ch === '@') {
        i = this.expectsValue ? annotationEnd(this.source, i) : annotationNameEnd(this.source, i);
        continue;
      }
      const next = this.tokenEnd(i);
      if (next === undefined) {
        return ch === '{' ? masked.length : lineEndOffset(masked, i);
      }
      i = this.codeEnd = next;
    }
    return this.expectsValue ? lineEndOffset(masked, this.codeEnd) : masked.length;
  }

  private nextLine(lineBreak: number): number | undefined {
    const { masked } = this.source;
    const next = nextCodeAt(masked, lineBreak);
    if (next === undefined) {
      return undefined;
    }
    const goesOn = this.expectsValue
      ? !matchesAt(NEXT_DECLARATION_RE, masked, next)
      : matchesAt(VALUE_CONTINUES_RE, masked, next) || (masked[next] === '{' && this.mayTakeLambda && !this.isDelegate) || (this.isTrying && matchesAt(HANDLER_RE, masked, next));
    return goesOn ? next : undefined;
  }

  private tokenEnd(at: number): number | undefined {
    const { masked, closeOf } = this.source;
    const ch = masked[at];
    const isCalled = !this.expectsValue;
    this.mayTakeLambda = false;
    if (ch === '(' || ch === '[' || ch === '{') {
      const close = closeOf(at);
      this.expectsValue = false;
      this.mayTakeLambda = isCalled && ch !== '[';
      return close === undefined ? undefined : close + 1;
    }
    if (ch === '"' || ch === '\'') {
      this.expectsValue = false;
      return quotedEnd(this.source, at);
    }
    if (ch === '`') {
      this.expectsValue = !this.expectsValue;
      return quotedEnd(this.source, at);
    }
    const typeTested = this.expectsValue ? undefined : endAt(TYPE_TEST_RE, masked, at);
    if (typeTested !== undefined) {
      return this.typeEnd(typeTested);
    }
    const wordEnd = endAt(WORD_RE, masked, at);
    if (wordEnd !== undefined) {
      return this.expectsValue ? this.valueWordEnd(masked.slice(at, wordEnd), wordEnd) : this.operatorWordEnd(masked.slice(at, wordEnd), wordEnd);
    }
    const numberEnd = endAt(NUMBER_RE, masked, at);
    if (numberEnd !== undefined) {
      this.expectsValue = false;
      return numberEnd;
    }
    return this.operatorEnd(at);
  }

  private valueWordEnd(word: string, end: number): number | undefined {
    const { source } = this;
    const { masked } = source;
    if (TAKES_CONDITION.has(word)) {
      return this.conditionEnd(end);
    }
    if (TAKES_VALUE.has(word)) {
      this.isTrying ||= word === 'try';
      return end;
    }
    if (masked[end] === '@' && !LEAVES.has(word) && word !== 'this' && word !== 'super') {
      return end + 1;
    }
    if (word === 'suspend' && matchesAt(ANONYMOUS_FUNCTION_RE, masked, end)) {
      return end;
    }
    this.expectsValue = false;
    if (word === 'object' && this.depth < MAX_NESTED) {
      return objectEnd(source, end, this.depth + 1);
    }
    if (word === 'fun' && this.depth < MAX_NESTED) {
      return functionEnd(source, end, this.depth + 1);
    }
    if (LEAVES.has(word)) {
      const labelEnd = masked[end] === '@' ? annotationNameEnd(source, end) : end;
      const next = endAt(BLANKS_RE, masked, labelEnd)!;
      this.expectsValue = word === 'return' && next < masked.length && !'\n;,)]}'.includes(masked[next]) && !matchesAt(ELSE_RE, masked, next);
      return labelEnd;
    }
    return end;
  }

  private operatorWordEnd(word: string, end: number): number | undefined {
    if (this.isTrying && word === 'catch') {
      this.expectsValue = true;
      return this.conditionEnd(end);
    }
    if (this.source.masked[end] === '@') {
      return end + 1;
    }
    this.expectsValue = true;
    return end;
  }

  private conditionEnd(from: number): number | undefined {
    const { masked, closeOf } = this.source;
    const open = endAt(SPACES_RE, masked, from)!;
    if (masked[open] !== '(') {
      return from;
    }
    const close = closeOf(open);
    return close === undefined ? undefined : close + 1;
  }

  private operatorEnd(at: number): number {
    const { masked } = this.source;
    if (!this.expectsValue) {
      const postfix = endAt(POSTFIX_RE, masked, at);
      if (postfix !== undefined) {
        return postfix;
      }
      const types = masked[at] === '<' ? typeArgumentsEnd(this.source, at) : undefined;
      if (types !== undefined && ONLY_TYPES_RE.test(masked.slice(at, types)) && matchesAt(AFTER_TYPE_ARGUMENTS_RE, masked, types)) {
        return types;
      }
      this.expectsValue = true;
    }
    return endAt(CONTAINS_RE, masked, at) ?? endAt(OPERATOR_RE, masked, at) ?? at + 1;
  }

  private typeEnd(from: number): number | undefined {
    const { masked, closeOf } = this.source;
    let end = from;
    for (;;) {
      const start = endAt(TYPE_PREFIX_RE, masked, end)!;
      const isInParens = masked[start] === '(';
      const close = isInParens ? closeOf(start) : undefined;
      if (isInParens && close === undefined) {
        return undefined;
      }
      const typeEnd = close === undefined ? this.namedTypeEnd(start) : close + 1;
      end = endAt(NULLABLE_RE, masked, typeEnd) ?? typeEnd;
      const next = endAt(TYPE_GOES_ON_RE, masked, end);
      if (next === undefined) {
        return end;
      }
      end = next;
    }
  }

  private namedTypeEnd(from: number): number {
    const { masked } = this.source;
    let end = from;
    for (let next = endAt(TYPE_NAME_RE, masked, from); next !== undefined; next = endAt(TYPE_NAME_RE, masked, end)) {
      end = (masked[next] === '<' ? typeArgumentsEnd(this.source, next) : undefined) ?? next;
    }
    return end;
  }
}

function typeStyle(source: MaskedText, continuesWith: RegExp, depth: number): HeaderStyle {
  return {
    continuesAfter: TYPE_CONTINUES_AFTER_RE,
    continuesWith,
    nextDeclaration: NEXT_DECLARATION_RE,
    skipAt: (at) => {
      const delegate = endAt(BY_RE, source.masked, at);
      return delegate === undefined ? undefined : new ValueReader(source, delegate, depth, true).end();
    },
  };
}

function objectEnd(source: MaskedText, from: number, depth: number): number {
  return headerEnd(source, from, typeStyle(source, OBJECT_CONTINUES_WITH_RE, depth));
}

function functionEnd(source: MaskedText, from: number, depth: number): number {
  return headerEnd(source, from, {
    continuesAfter: FUNCTION_CONTINUES_AFTER_RE,
    continuesWith: FUNCTION_CONTINUES_WITH_RE,
    nextDeclaration: NEXT_DECLARATION_RE,
    valueEnd: (at) => new ValueReader(source, at, depth).end(),
  });
}

export function kotlinTypeBody(source: MaskedText, { start, end }: { start: number; end: number }): { end: number } {
  const isObject = NAMED_OBJECT_RE.test(source.masked.slice(start, end));
  return { end: isObject ? objectEnd(source, end, 0) : headerEnd(source, end, typeStyle(source, TYPE_CONTINUES_WITH_RE, 0)) };
}

export function kotlinFunctionBody(source: MaskedText, found: { end: number }): { end: number } {
  const end = functionEnd(source, found.end, 0);
  return { end: source.masked[end] === ';' ? end + 1 : end };
}

export function kotlinConstructorBody(source: MaskedText, found: { start: number; end: number }): { end: number } | undefined {
  const isPrimary = CLASS_HEADER_BEFORE_RE.test(source.masked.slice(Math.max(0, found.start - MAX_LOOK_BACK), found.start));
  return isPrimary ? undefined : kotlinFunctionBody(source, found);
}
