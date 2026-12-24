import { afterAngles } from './angles';
import { OPEN_BRACE, opensBrace } from './mask/common';
import { MaskedText, openOf } from './maskedText';
import { allLetters } from './names';
import { Syntax } from './types';

export const MAX_HEADER_SCAN = 4000;

const TYPE_BEFORE_BRACE_RE = /(?:[:|&<,?]|=>|\b(?:is|extends))\s*$/;
const GO_TYPE_BEFORE_BRACE_RE = /\b(?:interface|struct)\s*$/;
const DEFAULT_VALUE_BEFORE_BRACE_RE = /\bdefault\s*$/;
const REQUIRES_BEFORE_BRACE_RE = /\brequires\s*(?:\((?:[^()]|\([^()]*\))*\)\s*)?$/;
const SPACE_RE = /\s*/y;
const SINGLE_COLON_RE = /(?<!:):(?!:)/;
const AFTER_INITIALIZER_RE = new RegExp(String.raw`\s*(?:,|${OPEN_BRACE})`, 'y');
const DART_VALUE_EXPECTED_RE = allLetters(/(?:[=?:,(&|*/%~^<]|(?<!\+)\+|(?<!-)-|\bconst)$/);
const AFTER_CONDITION_RE = /\s*[:.[(!?]/y;
const DART_SWITCH_RE = allLetters(/\bswitch$/);

export function matchesAt(re: RegExp, text: string, at: number): boolean {
  re.lastIndex = at;
  return re.test(text);
}

export function endAt(re: RegExp, text: string, at: number): number | undefined {
  return matchesAt(re, text, at) ? re.lastIndex : undefined;
}

function insideAngles({ masked, closeOf }: MaskedText, from: number, to: number): boolean {
  let depth = 0;
  for (let i = from; i < to; i++) {
    if ('([{'.includes(masked[i])) {
      i = closeOf(i) ?? to;
    } else if (masked[i] === '<') {
      depth++;
    } else if (masked[i] === '>' && masked[i - 1] !== '-' && masked[i - 1] !== '=') {
      depth--;
    }
  }
  return depth > 0;
}

export function codeBefore(masked: string, at: number): string {
  return masked.slice(0, at).trimEnd();
}

export function isDartSwitch(source: MaskedText, brace: number): boolean {
  const { masked } = source;
  const close = codeBefore(masked, brace).length - 1;
  const open = masked[close] === ')' ? openOf(source, close) : undefined;
  return open !== undefined && DART_SWITCH_RE.test(codeBefore(masked, open).slice(-10));
}

function genericStart(masked: string, end: number): number {
  let depth = 0;
  for (let i = end - 1; i >= Math.max(0, end - MAX_HEADER_SCAN); i--) {
    depth += masked[i] === '>' ? 1 : masked[i] === '<' ? -1 : 0;
    if (depth === 0) {
      return i;
    }
  }
  return end;
}

function isDartValue(source: MaskedText, open: number): boolean {
  const { masked, closeOf } = source;
  const before = codeBefore(masked, open);
  if (/(?<!\?)\?$/.test(before.slice(-2))) {
    return matchesAt(AFTER_CONDITION_RE, masked, (closeOf(open) ?? masked.length) + 1);
  }
  const expected = before.endsWith('>') ? codeBefore(masked, genericStart(masked, before.length)) : before;
  return DART_VALUE_EXPECTED_RE.test(expected.slice(-10)) || isDartSwitch(source, open);
}

export function headerBraces(source: MaskedText, syntax: Syntax, from: number): (open: number) => boolean {
  const { masked, closeOf } = source;
  const before = (open: number) => masked.slice(Math.max(from, open - 200), open);
  const header = (open: number) => masked.slice(Math.max(from, open - MAX_HEADER_SCAN), open);
  const afterColon = (open: number) => SINGLE_COLON_RE.test(header(open));
  switch (syntax) {
    case 'c':
    case 'jsx':
      return (open) => TYPE_BEFORE_BRACE_RE.test(before(open)) || insideAngles(source, Math.max(from, open - MAX_HEADER_SCAN), open);
    case 'go':
      return (open) => GO_TYPE_BEFORE_BRACE_RE.test(before(open));
    case 'java':
      return (open) => DEFAULT_VALUE_BEFORE_BRACE_RE.test(before(open));
    case 'rust':
      return (open) => insideAngles(source, Math.max(from, open - MAX_HEADER_SCAN), open);
    case 'cpp':
      return (open) => (afterColon(open) && matchesAt(AFTER_INITIALIZER_RE, masked, (closeOf(open) ?? masked.length) + 1)) || REQUIRES_BEFORE_BRACE_RE.test(before(open));
    case 'dart':
      return (open) => afterColon(open) && isDartValue(source, open);
    default:
      return () => false;
  }
}

const CATCH_RE = /\s*catch\s*(?=\()/y;
const OPEN_BRACE_RE = new RegExp(String.raw`\s*${OPEN_BRACE}`, 'y');

export function handlersEnd({ masked, closeOf }: MaskedText, tryEnd: number): number {
  let end = tryEnd;
  for (let open = endAt(CATCH_RE, masked, end); open !== undefined; open = endAt(CATCH_RE, masked, end)) {
    const afterBrace = endAt(OPEN_BRACE_RE, masked, (closeOf(open) ?? masked.length) + 1);
    const close = afterBrace === undefined ? undefined : closeOf(afterBrace - 1);
    if (close === undefined) {
      return end;
    }
    end = close + 1;
  }
  return end;
}

export function findBodyBrace(source: MaskedText, syntax: Syntax, from: number, arrowStartsBody = false): number | undefined {
  const { masked, closeOf } = source;
  const isInHeader = headerBraces(source, syntax, from);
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
    } else if (opensBrace(c) || (arrowStartsBody && c === '=' && masked[i + 1] === '>')) {
      return i;
    } else if (c === ';' || c === '}') {
      return undefined;
    }
  }
  return undefined;
}

export function bodyAfterParameters(syntax: Syntax, arrowStartsBody = false) {
  return (source: MaskedText, { end }: { end: number }): number | undefined => {
    const close = source.closeOf(end - 1);
    return close === undefined ? undefined : findBodyBrace(source, syntax, close + 1, arrowStartsBody);
  };
}

export function bodyAfterName(syntax: Syntax) {
  return (source: MaskedText, { end }: { end: number }): number | undefined => {
    const { masked, closeOf } = source;
    const first = endAt(SPACE_RE, masked, end)!;
    const open = masked[first] === '<' ? endAt(SPACE_RE, masked, afterAngles(source, first, MAX_HEADER_SCAN) ?? masked.length)! : first;
    const close = masked[open] === '(' ? closeOf(open) : undefined;
    return close === undefined ? undefined : findBodyBrace(source, syntax, close + 1, true);
  };
}
