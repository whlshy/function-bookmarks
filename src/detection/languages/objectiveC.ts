import { MaskedText } from '../maskedText';
import { MAX_HEADER_SCAN } from '../bodyBrace';
import { OPEN_BRACE, opensBrace } from '../mask/common';
import { execAt } from '../matches';
import { allLetters } from '../names';
import { BodyLocation, DetectionRule } from '../types';

const ID = String.raw`[A-Za-z_$][\w$]*`;
const TYPE_IN_PARENS = String.raw`\((?:[^(){};]|\((?:[^(){};]|\((?:[^(){};]|\([^(){};]*\))*\))*\))*\)`;
const BEFORE_AT = String.raw`^[^\n@;{}]*`;

const CLASS_END_RE = /@end\b|^[^\n@;{}]*@(?:interface|implementation|protocol)\b(?!\s*\()/gm;
const CATEGORY_RE = allLetters(/^([A-Za-z_$][\w$]*)[^(]*(?:\(\s*([\w$]*)\s*\))?/);
const WORDS_RE = allLetters(/[A-Za-z_$][\w$]*/g);
const ATTRIBUTE_RE = /^(?:__\w+|_(?:Nullable|Nonnull|Null_unspecified)|[A-Z][A-Z0-9]*_[A-Z0-9_]+|const|volatile|restrict|nullable|nonnull|null_unspecified|null_resettable)$/;
const BRACE_NEXT_RE = new RegExp(String.raw`;\s*(?=${OPEN_BRACE})`, 'y');

function classEnd({ masked }: MaskedText, { end }: { end: number }): BodyLocation {
  const found = execAt(CLASS_END_RE, masked, end);
  if (!found) {
    return { end: masked.trimEnd().length };
  }
  return { end: found[0] === '@end' ? found.index + found[0].length : masked.slice(0, found.index).trimEnd().length };
}

function categoryName({ masked }: MaskedText, nameStart: number, headerEnd: number): string {
  const [, name, category] = CATEGORY_RE.exec(masked.slice(nameStart, headerEnd))!;
  return category === undefined ? name : `${name} (${category})`;
}

function methodBody({ masked, closeOf }: MaskedText, { end }: { end: number }): number | undefined {
  for (let i = end; i < end + MAX_HEADER_SCAN && i < masked.length; i++) {
    const c = masked[i];
    if (opensBrace(c)) {
      return i;
    }
    if (c === ';') {
      BRACE_NEXT_RE.lastIndex = i;
      return BRACE_NEXT_RE.test(masked) ? BRACE_NEXT_RE.lastIndex : undefined;
    }
    if (c === '(' || c === '[') {
      i = closeOf(i) ?? masked.length;
    } else if ('})]@=+-/'.includes(c)) {
      return undefined;
    }
  }
  return undefined;
}

function withoutParentheses({ masked, closeOf }: MaskedText, from: number, to: number): string {
  const parts: string[] = [];
  let kept = from;
  for (let i = from; i < to; i++) {
    if (masked[i] === '(') {
      parts.push(masked.slice(kept, i));
      i = closeOf(i) ?? to;
      kept = i + 1;
    }
  }
  return [...parts, masked.slice(kept, to)].join(' ');
}

function selector(source: MaskedText, nameStart: number, headerEnd: number): string {
  const pieces = withoutParentheses(source, nameStart, headerEnd).split(':');
  const wordsIn = (piece: string) => (piece.match(WORDS_RE) ?? []).filter((word) => !ATTRIBUTE_RE.test(word));
  const [first] = pieces[0].match(WORDS_RE)!;
  if (pieces.length === 1) {
    return first;
  }
  const others = pieces.slice(1, -1).map(wordsIn).map((words) => (words.length > 1 ? words[words.length - 1] : ''));
  return [first, ...others].map((word) => `${word}:`).join('');
}

export const OBJC_CLASS_RULES = ['objc-class', 'objc-protocol'];

export function objectiveCRules(languages: string[]): DetectionRule[] {
  return [
    {
      id: 'objc-class',
      label: '@interface／@implementation Xxx … @end',
      languages,
      pattern: String.raw`${BEFORE_AT}@(?:interface|implementation)\s+(?<name>${ID})(?:\s*<(?:[^<>;{}@]|<[^<>;{}@]*>)*>)?(?:\s*\(\s*(?:${ID})?\s*\))?`,
      kind: 'class',
      body: 'brace',
      locateBody: classEnd,
      nameFrom: categoryName,
    },
    {
      id: 'objc-protocol',
      label: '@protocol Xxx … @end',
      languages,
      pattern: String.raw`${BEFORE_AT}@protocol\s+(?<name>${ID})(?![\w$])(?!\s*[;,])`,
      kind: 'class',
      body: 'brace',
      locateBody: classEnd,
    },
    {
      id: 'objc-method',
      label: '- (type)xxx:(type)a {}',
      languages,
      pattern: String.raw`^[ \t]*[-+][ \t]*(?:${TYPE_IN_PARENS}\s*)?(?<name>${ID})`,
      kind: 'method',
      body: 'brace',
      locateBody: methodBody,
      nameFrom: selector,
      within: ['class'],
      notDirectlyIn: ['cpp-class', 'cpp-enum'],
    },
  ];
}
