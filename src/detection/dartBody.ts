import { afterAngles } from './angles';
import { codeBefore, endAt, isDartSwitch, matchesAt, MAX_HEADER_SCAN } from './bodyBrace';
import { MaskedText } from './maskedText';
import { allLetters } from './names';

const SPACE_RE = /\s*/y;
const FUNCTION_BODY_RE = allLetters(/\s*(?:(?:async(?:[ \t]*\*)?|sync[ \t]*\*)\s*)?(?=\{|=>)/y);
const CONSTRUCTOR_END_RE = /\s*(?=[:{;=])/y;
const EXPRESSION_BEFORE_RE = allLetters(/(?:[=?:&|+*/%~^<!-]|\s>|=>|\b(?:const|new|return|await|throw|yield))$/);
const BEFORE_PATTERN_RE = /(?:[,{]|\|\||&&)$/;
const TYPE_NAME_RE = allLetters(/\b(?:class|enum|type)\s+(?:const\s+)?(?<name>[A-Za-z_$][\w$]*)/g);
const REST_OF_HEADER_RE = /(?:[^;{}]|\{[^;{}]*\}(?=\s*\)))*$/y;

const typeNames = new WeakMap<MaskedText, Map<number, string | undefined>>();

interface Found {
  start: number;
  end: number;
  name: string;
}

function typeNameOf(source: MaskedText, brace: number): string | undefined {
  const known = typeNames.get(source) ?? new Map<number, string | undefined>();
  typeNames.set(source, known);
  if (!known.has(brace)) {
    const header = source.masked.slice(Math.max(0, brace - MAX_HEADER_SCAN), brace);
    const last = [...header.matchAll(TYPE_NAME_RE)].pop();
    known.set(brace, last && matchesAt(REST_OF_HEADER_RE, header, last.index + last[0].length) ? last.groups?.name : undefined);
  }
  return known.get(brace);
}

function opensBlock(masked: string, open: number): boolean {
  return masked[open] === '{' && !'(,'.includes(codeBefore(masked, open).slice(-1));
}

function braceAround({ masked, openAround }: MaskedText, at: number): number | undefined {
  let open = openAround(at);
  while (open !== undefined && !opensBlock(masked, open)) {
    open = openAround(open);
  }
  return open;
}

function isSwitchArm(source: MaskedText, start: number): boolean {
  const brace = braceAround(source, start);
  return brace !== undefined && isDartSwitch(source, brace) && BEFORE_PATTERN_RE.test(codeBefore(source.masked, start).slice(-2));
}

function afterParameters({ masked, closeOf }: MaskedText, from: number): number | undefined {
  const open = endAt(SPACE_RE, masked, from)!;
  const close = masked[open] === '(' ? closeOf(open) : undefined;
  return close === undefined ? undefined : close + 1;
}

export function dartFunctionBody(source: MaskedText, { start, end }: Found): number | undefined {
  const { masked } = source;
  const generics = endAt(SPACE_RE, masked, end)!;
  const from = masked[generics] === '<' ? afterAngles(source, generics, MAX_HEADER_SCAN) : end;
  const after = from === undefined ? undefined : afterParameters(source, from);
  const body = after === undefined ? undefined : endAt(FUNCTION_BODY_RE, masked, after);
  return body === undefined || isSwitchArm(source, start) ? undefined : body;
}

export function dartConstructorBody(source: MaskedText, { start, end, name }: Found): number | undefined {
  const { masked } = source;
  const brace = braceAround(source, start);
  if (brace === undefined || typeNameOf(source, brace) !== name.split('.')[0]) {
    return undefined;
  }
  if (EXPRESSION_BEFORE_RE.test(codeBefore(masked, start).slice(-10))) {
    return undefined;
  }
  const after = afterParameters(source, end);
  return after !== undefined && endAt(CONSTRUCTOR_END_RE, masked, after) !== undefined ? after : undefined;
}
