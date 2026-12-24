import { endAt, matchesAt } from '../bodyBrace';
import { MaskedText } from '../maskedText';
import { execAt } from '../matches';
import { BodyLocation, DetectionRule } from '../types';
import { LanguageDef } from './define';

const Z_NAME = String.raw`(?:[A-Za-z_]\w*|@"[^"\n]*")`;
const Z_FN = String.raw`^[ \t]*(?:(?:pub|export|inline|noinline)\s+|extern(?:\s*"[^"\n]*")?\s+){0,4}fn\s+(?<name>${Z_NAME})\s*\(`;

const BEFORE_CODE_RE = /\s*(?=\S)/y;
const TOKEN_RE = /\w+|\S/y;
const VALUE_FOLLOWS_RE = /[ \t]*\{|\s*(?:\.|\{\s*[.}])/y;
const NEXT_DECLARATION_RE = /(?:pub|export|inline|noinline)\b|extern(?:\s*"[^"\n]*")?\s+fn\b|comptime\s*(?:\{|(?:const|var)\b)|test\s*["{]|fn\s+[\w@]|(?:const|var)\s+(?:\w+|@"[^"\n]*")\s*[=:]/y;
const BEFORE_BRACES_IN_TYPE = new Set(['error', 'struct', 'enum', 'union', 'opaque', 'switch', ':', '.']);
const MAX_RETURN_TYPE_TOKENS = 300;

type Found = { end: number };

function braceAfter({ masked }: MaskedText, at: number): number | undefined {
  const next = endAt(BEFORE_CODE_RE, masked, at);
  return next !== undefined && masked[next] === '{' ? next : undefined;
}

function typeBody(source: MaskedText, { end }: Found): number | undefined {
  const { masked, closeOf } = source;
  const next = endAt(BEFORE_CODE_RE, masked, end);
  const tagClose = next !== undefined && masked[next] === '(' ? closeOf(next) : undefined;
  const open = braceAfter(source, tagClose === undefined ? end : tagClose + 1);
  const close = open === undefined ? undefined : closeOf(open);
  return close !== undefined && matchesAt(VALUE_FOLLOWS_RE, masked, close + 1) ? undefined : open;
}

function functionBody({ masked, closeOf }: MaskedText, { end }: Found): BodyLocation | undefined {
  const parametersClose = closeOf(end - 1);
  if (parametersClose === undefined) {
    return undefined;
  }
  let at = parametersClose + 1;
  let isBraceInType = false;
  for (let tokens = 0; tokens < MAX_RETURN_TYPE_TOKENS; tokens++) {
    const start = endAt(BEFORE_CODE_RE, masked, at);
    if (start === undefined) {
      break;
    }
    if (matchesAt(NEXT_DECLARATION_RE, masked, start)) {
      return { end: at };
    }
    const [token] = execAt(TOKEN_RE, masked, start)!;
    if (token === ';' || token === '}' || (token === '{' && !isBraceInType)) {
      return start;
    }
    const close = '([{'.includes(token) ? closeOf(start) : undefined;
    at = close === undefined ? start + token.length : close + 1;
    isBraceInType = token === '(' ? isBraceInType : BEFORE_BRACES_IN_TYPE.has(token);
  }
  return parametersClose + 1;
}

const rules: DetectionRule[] = [
  {
    id: 'zig-type',
    label: 'const Xxx = struct／enum／union {}',
    languages: ['zig'],
    pattern: String.raw`^[ \t]*(?:(?:pub|comptime)\s+){0,2}(?:const|var)\s+(?<name>${Z_NAME})\s*(?::[^=;\n]*)?=\s*(?:(?:extern|packed)\s+)?(?:struct|enum|union|opaque)\b`,
    kind: 'class',
    body: 'brace',
    locateBody: typeBody,
  },
  {
    id: 'zig-method',
    label: '型別內的 fn xxx() {}',
    languages: ['zig'],
    pattern: Z_FN,
    kind: 'method',
    body: 'brace',
    within: ['class', 'function'],
    locateBody: functionBody,
  },
  {
    id: 'zig-fn',
    label: 'fn xxx() {}',
    languages: ['zig'],
    pattern: Z_FN,
    kind: 'function',
    body: 'brace',
    locateBody: functionBody,
  },
  {
    id: 'zig-test',
    label: 'test "xxx" {}',
    languages: ['zig'],
    pattern: String.raw`^[ \t]*test\s*"(?<name>(?:[^"\\\n]|\\.)+)"`,
    matchRaw: true,
    kind: 'block',
    body: 'brace',
    locateBody: (source, { end }) => braceAfter(source, end),
  },
];

export const zig: LanguageDef = {
  syntax: { zig: 'zig' },
  extensions: { '.zig': 'zig' },
  projectExtensions: ['zig'],
  rules,
};
