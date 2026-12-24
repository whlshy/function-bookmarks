import { afterAngles, anglesSkipper } from '../angles';
import { endAt, headerBraces, matchesAt, MAX_HEADER_SCAN } from '../bodyBrace';
import { OPEN_BRACE, opensBrace } from '../mask/common';
import { MaskedText, openOf } from '../maskedText';
import { allLetters } from '../names';

const SPACE_RE = /\s*/y;
const CALLED_AGAIN_RE = /\s*\(/y;
const FINAL_RE = allLetters(/(?:final|sealed|abstract)\b\s*/y);
const TRY_RE = allLetters(/try\b/y);
const REQUIRES_RE = allLetters(/\brequires\b/);
const PLAIN_NAMES_RE = allLetters(/^\(\s*[A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*\s*\)$/);
const OLD_STYLE_PARAMETERS_RE = allLetters(new RegExp(String.raw`(?:\s*[A-Za-z_][^;{}=]{0,300};){1,50}\s*(?=${OPEN_BRACE})`, 'y'));

const LINE_ABOVE_RE = allLetters(/(?:^|[\s;}])([^\s;{}]+)\s*$/);
const NOT_TYPE_RE = allLetters(/^(?:.*[:,=(!?|+/%^-]|.*&&|else|do|return|case|default|co_return|co_await|co_yield|goto|throw|new|delete)$/);
const MACROS_RE = allLetters(/^(?:(?:const|volatile|noexcept|override|final|&&?|[A-Z][A-Z0-9_]*)\s+)*(?:[A-Z][A-Z0-9_]*|_\w+_|__attribute__|__declspec|alignas|_Alignas|decltype|noexcept)\s*$/);
const TYPED_PARAMETERS_RE = allLetters(/^\(\s*void\s*\)|[\w>*&]\s+[*&]*[A-Za-z_]/);
const FUNCTION_POINTER_RE = allLetters(/\w\s*\(\s*\*\s*\w*\s*\)\s*\(/);
const OPERATOR_WORDS_RE = allLetters(/(?<!\w)(?:and|or|not|xor|bitand|bitor|not_eq|and_eq|or_eq)(?!\w)/g);
const EMPTY_PARENS_RE = /^\(\s*\)/;
const BLANK_LINE_RE = /\n[ \t\r]*\n/;
const CLASS_HEADER_RE = allLetters(/(?<!\w)(?:class|struct|union)(?!\w)[^;{}]*$/);
const QUALIFIER_BEFORE_RE = allLetters(/(?<!\w)(?:const|volatile|noexcept|override|final)$/);
const MAX_ATTRIBUTES = 8;
const MAX_LOOK_BACK = 300;

function followsType({ masked }: MaskedText, start: number, closedByDecltype: (close: number) => boolean): boolean {
  const before = masked.slice(Math.max(0, start - MAX_LOOK_BACK), start);
  const above = LINE_ABOVE_RE.exec(before)?.[1];
  if (!above || NOT_TYPE_RE.test(above)) {
    return false;
  }
  return !above.endsWith(')') || closedByDecltype(start - before.length + before.trimEnd().length - 1);
}

const OUTSIDE_CONSTRUCTOR_RE = allLetters(/(?<![\w])([A-Za-z_]\w*)(?:<[^]*>)?::~?\1$/);
const TYPE_CALL_RE = allLetters(/\b(?:decltype|__attribute__|__declspec)\s*$/);

export function bodyBelowType(source: MaskedText, found: { start: number; end: number; name: string }): number | undefined {
  if (OUTSIDE_CONSTRUCTOR_RE.test(found.name)) {
    return undefined;
  }
  const { masked } = source;
  const isTypeCall = (close: number) => {
    const open = openOf(source, close);
    return open !== undefined && TYPE_CALL_RE.test(masked.slice(Math.max(0, open - 30), open));
  };
  return followsType(source, found.start, isTypeCall) ? functionBody(source, found) : undefined;
}

function closesParametersAt({ masked }: MaskedText, at: number): number | undefined {
  let end = at;
  for (let qualifier: string | undefined = ''; qualifier !== undefined; qualifier = QUALIFIER_BEFORE_RE.exec(masked.slice(Math.max(0, end - 10), end))?.[0]) {
    end -= qualifier.length;
    while (end > 0 && /[\s&]/.test(masked[end - 1])) {
      end--;
    }
  }
  return masked[end - 1] === ')' ? end - 1 : undefined;
}

function headerPartStart({ masked }: MaskedText, end: number): number {
  let start = end;
  while (start > 0 && end - start < MAX_LOOK_BACK && !';{})'.includes(masked[start - 1])) {
    start--;
  }
  return start;
}

function hasTypedParameters(masked: string, open: number, close: number): boolean {
  let parameters = masked.slice(open, Math.min(close + 1, open + MAX_LOOK_BACK)).replace(OPERATOR_WORDS_RE, ',');
  for (let i = 0, outer = ''; i < MAX_ATTRIBUTES && outer !== parameters && TYPED_PARAMETERS_RE.test(parameters); i++) {
    outer = parameters;
    parameters = parameters.replace(/(?<=.)\([^()]*\)/g, ',');
  }
  return TYPED_PARAMETERS_RE.test(parameters) || FUNCTION_POINTER_RE.test(masked.slice(open + 1, Math.min(close, open + MAX_LOOK_BACK)));
}

function isInClassNamed({ masked, openAround }: MaskedText, at: number, name: string): boolean {
  const brace = openAround(at);
  const header = brace === undefined ? undefined : CLASS_HEADER_RE.exec(masked.slice(Math.max(0, brace - MAX_LOOK_BACK), brace))?.[0];
  return !!header?.split(/\W+/).includes(name);
}

function isAttributeOfHeaderAbove(source: MaskedText, start: number, open: number, close: number): boolean {
  const { masked } = source;
  if (!MACROS_RE.test(masked.slice(start, open)) || hasTypedParameters(masked, open, close)) {
    return false;
  }
  let above = closesParametersAt(source, start);
  if (above !== undefined && EMPTY_PARENS_RE.test(masked.slice(open, close + 1)) && BLANK_LINE_RE.test(masked.slice(above, start))) {
    return false;
  }
  for (let i = 0; above !== undefined && i < MAX_ATTRIBUTES; i++) {
    const parameters = openOf(source, above) ?? above;
    const part = masked.slice(headerPartStart(source, parameters), parameters).trim();
    if (!MACROS_RE.test(part) || hasTypedParameters(masked, parameters, above) || isInClassNamed(source, parameters, part)) {
      return true;
    }
    above = closesParametersAt(source, masked.lastIndexOf(part, parameters));
  }
  return false;
}

export function functionBody(source: MaskedText, { start, end }: { start: number; end: number }): number | undefined {
  const { masked, closeOf } = source;
  const open = end - 1;
  const close = closeOf(open);
  if (close === undefined || matchesAt(CALLED_AGAIN_RE, masked, close + 1) || isAttributeOfHeaderAbove(source, start, open, close)) {
    return undefined;
  }
  const oldStyle = close - open < MAX_HEADER_SCAN && PLAIN_NAMES_RE.test(masked.slice(open, close + 1)) ? endAt(OLD_STYLE_PARAMETERS_RE, masked, close + 1) : undefined;
  return oldStyle ?? bodyAfter(source, close + 1);
}

function bodyAfter(source: MaskedText, from: number): number | undefined {
  const { masked, closeOf } = source;
  const isInHeader = headerBraces(source, 'cpp', from);
  const afterAnglesAt = anglesSkipper(source, MAX_HEADER_SCAN, true);
  let initializing = false;
  let tryAt: number | undefined;
  let limit = from + MAX_HEADER_SCAN;
  for (let i = from; i < limit && i < masked.length; i++) {
    const c = masked[i];
    if (c === ' ') {
      limit++;
    } else if (c === '(' || c === '[' || (c === '{' && isInHeader(i))) {
      const close = closeOf(i);
      if (close === undefined) {
        return undefined;
      }
      limit += close - i;
      i = close;
    } else if (opensBrace(c)) {
      return tryAt ?? i;
    } else if (c === '<') {
      i = afterAnglesAt(i) - 1;
    } else if (c === ':') {
      initializing ||= masked[i + 1] !== ':';
      i += masked[i + 1] === ':' ? 1 : 0;
    } else if (c === 't' && /\s|\)/.test(masked[i - 1])) {
      tryAt ??= endAt(TRY_RE, masked, i) && i;
    } else if (';})'.includes(c) || (!initializing && ',='.includes(c) && !REQUIRES_RE.test(masked.slice(from, i)))) {
      return undefined;
    }
  }
  return undefined;
}

export function typeBody(source: MaskedText, { end }: { end: number }): number | undefined {
  const { masked, closeOf } = source;
  let i = endAt(SPACE_RE, masked, end)!;
  if (masked[i] === '<') {
    i = endAt(SPACE_RE, masked, afterAngles(source, i, MAX_HEADER_SCAN, true) ?? masked.length)!;
  }
  i = endAt(FINAL_RE, masked, i) ?? i;
  if (opensBrace(masked[i])) {
    return i;
  }
  if (masked[i] !== ':' || masked[i + 1] === ':') {
    return undefined;
  }
  const afterAnglesAt = anglesSkipper(source, MAX_HEADER_SCAN, true);
  for (const limit = i + MAX_HEADER_SCAN; i < limit && i < masked.length; i++) {
    const c = masked[i];
    if (opensBrace(c)) {
      return i;
    }
    if (c === '(' || c === '[') {
      i = closeOf(i) ?? masked.length;
    } else if (c === '<') {
      i = afterAnglesAt(i) - 1;
    } else if (';})'.includes(c)) {
      return undefined;
    }
  }
  return undefined;
}
