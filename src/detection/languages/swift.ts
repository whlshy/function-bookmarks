import { endAt, matchesAt } from '../bodyBrace';
import { annotationEnd, headerEnd, headerStop, HeaderStyle } from '../headerEnd';
import { MaskedText } from '../maskedText';
import { allLetters, withAllLetters } from '../names';
import { BodyLocation, DetectionRule } from '../types';
import { LanguageDef } from './define';
import { ARGUMENTS, NOT_TWO_WORDS, TYPE_ARGUMENTS } from './fragments';

const SW_NAME = String.raw`(?:[A-Za-z_]\w*|\x60[^\x60\n]+\x60)`;
const SW_OPERATOR_CHAR = String.raw`[-+*/%=<>!&|^~?.\u00a1-\u00a7\u00a9\u00ab\u00ac\u00ae\u00b0\u00b1\u00b6\u00bb\u00bf\u00d7\u00f7\u2016\u2017\u2020-\u2027\u2030-\u203e\u2041-\u2053\u2055-\u205e\u2190-\u23ff\u2500-\u2775\u2794-\u2bff\u2e00-\u2e7f\u3001-\u3003\u3008-\u3020\u3030\u0300-\u036f\u1dc0-\u1dff\u20d0-\u20ff\ufe00-\ufe0f\ufe20-\ufe2f]`;
const SW_OPERATOR = String.raw`${SW_OPERATOR_CHAR}+?(?=\s*\(|<[A-Za-z_@]|\s+<)`;
const swiftAttribute = (space: string) => String.raw`@[A-Za-z_][\w.]*(?:${TYPE_ARGUMENTS}(?:${ARGUMENTS})?${space}*|${ARGUMENTS}${space}*|${space}+)`;
const SW_MODIFIER = String.raw`(?:public|private|fileprivate|internal|package|open|final|static|class|override|mutating|nonmutating|convenience|required|nonisolated|isolated|dynamic|prefix|postfix|infix|consuming|borrowing|__consuming|__owned|__shared|distributed|optional|indirect)(?:\(\w+\))?[ \t]+`;
const SW_MODIFIERS = String.raw`(?:${swiftAttribute('[ \t]')}|${SW_MODIFIER})*`;
const SW_INITIALIZER = String.raw`init(?=\s*(?:[?!]\s*)?(?:<|\((?!\s*[A-Za-z_]\w*\s*\)\s*\{)))`;
const SW_DECLARATION = String.raw`(?:${swiftAttribute('\\s')}|${SW_MODIFIER})*(?:(?:func|struct|enum|protocol|extension|var|let|typealias|import|case|subscript|associatedtype)\b|(?:class|actor)\s+[A-Za-z_\x60]|${SW_INITIALIZER}|deinit\s*\{)`;
const SW_TYPE_KEYWORD = String.raw`(?:(?:class|struct|enum|protocol|extension)\s+|actor[ \t]+)(?!${SW_DECLARATION})`;
const SW_COLLECTION = String.raw`\[(?:[^[\]]|\[(?:[^[\]]|\[[^[\]]*\])*\])*\]`;
const SW_TYPE = String.raw`(?:${SW_NAME}(?:(?:${TYPE_ARGUMENTS})?\.${SW_NAME})*|${SW_COLLECTION})\??`;
const SWIFT_FUNC = String.raw`^[ \t]*${SW_MODIFIERS}(?:func\s*${NOT_TWO_WORDS}(?<name>(?<=\s)${SW_NAME}|${SW_OPERATOR})|(?<otherName>${SW_INITIALIZER}|deinit(?=\s*\{)))`;

const SWIFT_PROPERTY = String.raw`^[ \t]*(?:${SW_MODIFIERS}(?:weak|unowned(?:\(\w+\))?)[ \t]+)?${SW_MODIFIERS}var\s+(?<name>${SW_NAME})(?=\s*:)`;

const SWIFT_HEADER: HeaderStyle = {
  continuesAfter: allLetters(/(?:->|==|[:,&.~]|\b(?:where|some|any|each|repeat|inout|sending|borrowing|consuming))$/),
  continuesWith: allLetters(/[{(<:,.&]|->|==|(?:where|throws|rethrows|async|reasync)\b/y),
  nextDeclaration: new RegExp(withAllLetters(String.raw`[)\]}]|${SW_DECLARATION}`), 'y'),
};

const SWIFT_PROPERTY_TYPE = {
  continuesAfter: SWIFT_HEADER.continuesAfter,
  continuesWith: allLetters(/[{&.:<]|->|(?:async|throws|rethrows)\b/y),
  nextDeclaration: new RegExp(withAllLetters(String.raw`[)\]}]|${SW_DECLARATION}|(?:if|for|while|switch|guard|return|do|defer|repeat|break|continue|throw|try|await)\b`), 'y'),
  stopsAtValue: true,
};
const BETWEEN_ACCESSORS_RE = /[\s;]*/y;
const WORD_RE = allLetters(/\w+/y);
const OBSERVER_BODY_RE = /\s*(?:\([^()]*\)\s*)?\{/y;
const ACCESSORS = new Set(['get', 'set', '_read', '_modify', 'read', 'modify']);
const ARGUMENT_RE = /[ \t]*\(/y;
const TAKES_ARGUMENT = new Set(['throws', 'nonisolated']);
const OBSERVERS = new Set(['willSet', 'didSet']);
const BESIDE_ACCESSORS = new Set(['async', 'throws', 'mutating', 'nonmutating', 'nonisolated', 'isolated', '__consuming', 'consuming', 'borrowing']);

function hasOwnCode(source: MaskedText, from: number, close: number): boolean {
  const { masked, closeOf } = source;
  let hasAccessor = false;
  for (let i = endAt(BETWEEN_ACCESSORS_RE, masked, from)!; i < close; i = endAt(BETWEEN_ACCESSORS_RE, masked, i)!) {
    if (masked[i] === '@') {
      i = annotationEnd(source, i);
      continue;
    }
    const wordEnd = endAt(WORD_RE, masked, i);
    const word = masked.slice(i, wordEnd);
    if (wordEnd === undefined || (OBSERVERS.has(word) && matchesAt(OBSERVER_BODY_RE, masked, wordEnd))) {
      return wordEnd === undefined;
    }
    const argument = endAt(ARGUMENT_RE, masked, wordEnd);
    if ((!ACCESSORS.has(word) && !BESIDE_ACCESSORS.has(word)) || (argument !== undefined && !TAKES_ARGUMENT.has(word))) {
      return true;
    }
    hasAccessor ||= ACCESSORS.has(word);
    i = argument === undefined ? wordEnd : (closeOf(argument - 1) ?? close) + 1;
  }
  return !hasAccessor;
}

function swiftBody(source: MaskedText, { end }: { end: number }): { end: number } {
  return { end: headerEnd(source, end, SWIFT_HEADER) };
}

function swiftPropertyBody(source: MaskedText, { end }: { end: number }): BodyLocation | undefined {
  const { masked, closeOf } = source;
  const open = headerStop(source, end, SWIFT_PROPERTY_TYPE);
  if (masked[open] !== '{') {
    return undefined;
  }
  const close = closeOf(open) ?? masked.length;
  return hasOwnCode(source, open + 1, close) ? { end: Math.min(close + 1, masked.length) } : undefined;
}

const rules: DetectionRule[] = [
  {
    id: 'swift-type',
    label: 'class／struct／enum／protocol／extension Xxx',
    languages: ['swift'],
    pattern: String.raw`^[ \t]*${SW_MODIFIERS}${SW_TYPE_KEYWORD}(?<name>${SW_TYPE})`,
    kind: 'class',
    body: 'brace',
    locateBody: swiftBody,
  },
  {
    id: 'swift-method',
    label: '型別內的 func xxx()／init()',
    languages: ['swift'],
    pattern: SWIFT_FUNC,
    kind: 'method',
    body: 'brace',
    optionalBody: true,
    within: ['class'],
    locateBody: swiftBody,
  },
  {
    id: 'swift-func',
    label: 'func xxx()',
    languages: ['swift'],
    pattern: SWIFT_FUNC,
    kind: 'function',
    body: 'brace',
    optionalBody: true,
    locateBody: swiftBody,
  },
  {
    id: 'swift-type-property',
    label: '型別內的計算屬性 var xxx: Xxx { … }',
    languages: ['swift'],
    pattern: SWIFT_PROPERTY,
    kind: 'method',
    body: 'brace',
    within: ['class'],
    locateBody: swiftPropertyBody,
  },
  {
    id: 'swift-property',
    label: '計算屬性 var xxx: Xxx { … }',
    languages: ['swift'],
    pattern: SWIFT_PROPERTY,
    kind: 'function',
    body: 'brace',
    locateBody: swiftPropertyBody,
  },
];

export const swift: LanguageDef = {
  syntax: { swift: 'swift' },
  extensions: { '.swift': 'swift' },
  projectExtensions: ['swift'],
  rules,
};
