import { afterAngles, beforeAngles } from '../angles';
import { endAt, matchesAt, MAX_HEADER_SCAN } from '../bodyBrace';
import { lineEndOffset } from '../lines';
import { MaskedText, openOf } from '../maskedText';
import { allLetters, isNameChar } from '../names';
import { BodyLocation } from '../types';

const MAX_TYPE_LENGTH = 20_000;
const CONTROL_FLOW = ['if', 'for', 'while', 'switch', 'catch', 'with', 'function', 'case'];

const SPACE_RE = /\s*/y;
const TYPE_PREFIX_RE = allLetters(/\s*(?:(?:keyof|typeof|readonly|unique|infer|asserts|abstract|new)(?![\w$])|[|&-])\s*/y);
const WORD_RE = allLetters(/[\w$#]+/y);
const UNIT_JOIN_RE = /[ \t]*(?=[<[(])|\s*(?=\.(?!\.))/y;
const TYPE_JOIN_RE = allLetters(/\s*(?:[|&]|(?:is|extends|in)(?![\w$]))\s*/y);
const TERNARY_RE = /\s*([?:])\s*/y;
const AFTER_PARAMETER_RE = /\s*(?:[:,?)]|=(?![=>]))/y;
const ARROW_RE = /\s*=>/y;
const COLON_RE = /[ \t]*(?:[?!][ \t]*)?:/y;
const AFTER_PARAMETERS_RE = /\s*(?:=>|[{:])/y;
const PARAMETER_COLON_RE = /\s*:/y;
const ASSIGN_RE = /\s*(?:[?!]\s*)?=(?![=>])\s*/y;
const ASYNC_RE = allLetters(/async(?![\w$])\s*(?=[(<\w$])/y);
const FUNCTION_RE = allLetters(/(?:async\s+)?function(?![\w$])/y);
const FUNCTION_NAME_RE = allLetters(/\s*(?:\*\s*)?(?:[\w$]+\s*)?/y);
const NAMED_RE = allLetters(/\s*(?:\*\s*)?[\w$]/y);
const SAME_LINE_BRACE_RE = /[ \t]*\{/y;
const BRACE_RE = /\s*\{/y;

const BALANCED_BRACES_RE = /([<,|&:(=]\s*)?\{[^{}]*\}/g;
const TYPE_KEYWORD_RE = allLetters(/(?<![\w$.])(?:class(?=\s|$|<)|interface(?=[ \t]+(?!(?:in|instanceof)(?![\w$]))[A-Za-z_$]))/g);
const ALIAS_RE = allLetters(/(?<![\w$.])type\s+[A-Za-z_$][\w$]*\s*(?=[<=])/g);
const ALIAS_VALUE_RE = /\s*=(?!>)/y;
const VALUE_BEFORE_RE = allLetters(/(?:=|(?<![\w$.])(?:return|default|yield|await))$/);
const VARIABLE_VALUE_RE = allLetters(/^[ \t]*(?:export[ \t]+)?(?:const|let|var)[ \t][^;{}]*(?![\s\S])/m);
const CALLED_RE = allLetters(/(?:[\w$)\]]|(?<!=)>)$/);
const TYPE_BEFORE_RE = allLetters(/(?:(?<![\w$.])(?:as|satisfies)|<)$/);
const CALLED_IN_CASE_RE = allLetters(/^[ \t]*case(?![\w$])/);
const FUNCTION_HEADER_RE = allLetters(/(?<![\w$.])function(?![\w$])[^;()]*$/);
const METHOD_HEADER_RE = allLetters(/^[ \t]*(?:@[\w$.]+(?:\((?:[^()]|\([^()]*\))*\))?[ \t]+)*(?:[\w$]+[ \t]+)*(?:\*[ \t]*)?#?[\w$]+\s*(?:<[^;()]*>)?\s*$/);
const PARAMETER_ANNOTATION_RE = allLetters(/[(,]\s*(?:@[\w$.]+(?:\([^()]*\))?\s+)*(?:(?:public|private|protected|readonly|override)\s+)*(?:\.{3})?[\w$]+\s*\??\s*:\s*$/);
const VARIABLE_ANNOTATION_RE = allLetters(/\b(?:const|let|var)\s+[\w$]+\s*!?\s*:\s*$/);
const LOGICAL_RE = /&&|\|\||\?\?/;
const TYPE_PARAMETER_PREFIX_RE = allLetters(/\s*(?:(?:const|in|out)\s+(?=[\w$]))*/y);
const AFTER_TYPE_PARAMETERS_RE = allLetters(/\s*(?:[({=]|(?:extends|implements)(?![\w$]))/y);
const DECLARED_TYPE_RE = allLetters(/(?<![\w$.])(?:(?:class|interface|type)\s+[\w$]+|class)\s*$/);
const NEXT_ARGUMENT_RE = /\s*,\s*/y;
const NEXT_PARAMETER_RE = /\s*(?:,|=(?![=>]))\s*/y;
const TERNARY_BEFORE_RE = /\?\s*$/;
const MAX_NEST = 50;
const CASE_RE = allLetters(/\b(?:case\b[^{};]*|default\s*):\s*$/);
const OBJECT_BODY_RE = allLetters(/(?:[=([,:?|&]|\b(?:return|default|yield|await|in|of|extends|typeof))\s*$/);

function afterQuoted(masked: string, from: number): number | undefined {
  const close = masked.indexOf(masked[from], from + 1);
  return close === -1 ? undefined : close + 1;
}

function isParameterList({ masked, closeOf }: MaskedText, open: number): boolean {
  const first = endAt(SPACE_RE, masked, open + 1)!;
  if (masked[first] === ')' || masked.startsWith('...', first)) {
    return true;
  }
  const close = '[{'.includes(masked[first] || ' ') ? closeOf(first) : undefined;
  const afterName = close === undefined ? endAt(WORD_RE, masked, first) : close + 1;
  return afterName !== undefined && matchesAt(AFTER_PARAMETER_RE, masked, afterName);
}

function afterTypeUnit(source: MaskedText, from: number): { end: number; isParameters?: boolean } | undefined {
  const { masked, closeOf } = source;
  const ch = masked[from] ?? '';
  let end: number | undefined;
  if ('([{'.includes(ch) && ch) {
    const close = closeOf(from);
    end = close === undefined ? undefined : close + 1;
  } else if (ch === '<') {
    end = afterAngles(source, from);
  } else if ('"\'`'.includes(ch) && ch) {
    end = afterQuoted(masked, from);
  } else {
    end = endAt(WORD_RE, masked, from);
  }
  while (end !== undefined) {
    let next: number | undefined;
    const joined: number = endAt(UNIT_JOIN_RE, masked, end) ?? end;
    if (masked[joined] === '<' && ch !== '<') {
      next = afterAngles(source, joined);
    } else if (masked[joined] === '[') {
      const close = closeOf(joined);
      next = close === undefined ? undefined : close + 1;
    } else if (masked[joined] === '.') {
      next = endAt(WORD_RE, masked, endAt(SPACE_RE, masked, joined + 1)!);
    } else if (masked[joined] === '(' && masked.slice(from, end) === 'import') {
      const close = closeOf(joined);
      next = close === undefined ? undefined : close + 1;
    } else {
      return { end, isParameters: ch === '(' && closeOf(from) === end - 1 && isParameterList(source, from) };
    }
    end = next;
  }
  return undefined;
}

export function afterType(source: MaskedText, from: number): number | undefined {
  const { masked } = source;
  let at = from;
  let conditions = 0;
  let branches = 0;
  while (at < from + MAX_TYPE_LENGTH) {
    for (let next = endAt(TYPE_PREFIX_RE, masked, at); next !== undefined; next = endAt(TYPE_PREFIX_RE, masked, at)) {
      at = next;
    }
    at = endAt(SPACE_RE, masked, at)!;
    if (masked[at] === '<') {
      at = afterAngles(source, at) ?? masked.length;
      continue;
    }
    const unit = afterTypeUnit(source, at);
    if (!unit) {
      return undefined;
    }
    at = unit.end;
    const afterArrow = unit.isParameters ? endAt(ARROW_RE, masked, at) : undefined;
    if (afterArrow !== undefined) {
      at = afterArrow;
      continue;
    }
    const joined = endAt(TYPE_JOIN_RE, masked, at);
    if (joined !== undefined) {
      conditions += /extends/.test(masked.slice(at, joined)) ? 1 : 0;
      at = joined;
      continue;
    }
    TERNARY_RE.lastIndex = at;
    const mark = TERNARY_RE.exec(masked)?.[1];
    if (mark === '?' && conditions > 0) {
      conditions--;
      branches++;
    } else if (mark === ':' && branches > 0) {
      branches--;
    } else {
      return at;
    }
    at = TERNARY_RE.lastIndex;
  }
  return undefined;
}

type BraceKind = 'class' | 'object' | 'type' | 'block';

function rememberedAt<T>(find: (source: MaskedText, open: number) => T): (source: MaskedText, open: number) => T {
  const knownOf = new WeakMap<MaskedText, Map<number, T>>();
  return (source, open) => {
    const known = knownOf.get(source) ?? new Map<number, T>();
    knownOf.set(source, known);
    const found = known.has(open) ? known.get(open)! : find(source, open);
    known.set(open, found);
    return found;
  };
}

function withoutBalancedBraces(header: string): string {
  let text = header;
  for (let i = 0; i < 20; i++) {
    const shorter = text.replace(BALANCED_BRACES_RE, (_all, typeBefore: string | undefined) => (typeBefore ? `${typeBefore}0` : ';'));
    if (shorter === text) {
      break;
    }
    text = shorter;
  }
  return text;
}

function collapsed(text: string): string {
  let shorter = text;
  for (let i = 0; i < MAX_NEST; i++) {
    const next = shorter.replace(/\{[^{}]*\}|\[[^[\]]*\]/g, '_');
    if (next === shorter) {
      break;
    }
    shorter = next;
  }
  return shorter;
}

function codeEndBefore(masked: string, at: number): number {
  let end = at;
  while (end > 0 && /\s/.test(masked[end - 1])) {
    end--;
  }
  return end;
}

function isAnnotated(source: MaskedText, open: number, header: string): boolean {
  const { masked, openAround } = source;
  if (!/:\s*$/.test(header)) {
    return false;
  }
  const outer = openAround(open);
  if (outer !== undefined && masked[outer] === '(') {
    return PARAMETER_ANNOTATION_RE.test(collapsed(masked.slice(Math.max(outer, open - MAX_HEADER_SCAN), open)));
  }
  return VARIABLE_ANNOTATION_RE.test(header) || isReturnType(source, open) || (outer !== undefined && kindOf(source, outer) === 'class');
}

function lastMatch(re: RegExp, text: string): RegExpExecArray | undefined {
  let last: RegExpExecArray | undefined;
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    last = m;
  }
  return last;
}

function isInAlias(source: MaskedText, open: number, before: string): boolean {
  const alias = lastMatch(ALIAS_RE, before);
  const afterName = alias && open - before.length + alias.index + alias[0].length;
  const afterParameters = afterName !== undefined && source.masked[afterName] === '<' ? afterAngles(source, afterName) : afterName;
  const value = afterParameters === undefined ? undefined : endAt(ALIAS_VALUE_RE, source.masked, afterParameters);
  const end = value === undefined ? undefined : afterType(source, value);
  return end !== undefined && end > open;
}

function typeOpenedAt(source: MaskedText, open: number, before: string): 'class' | 'type' | undefined {
  const { masked, closeOf } = source;
  const keyword = lastMatch(TYPE_KEYWORD_RE, before);
  let i = keyword ? open - before.length + keyword.index + keyword[0].length : open + 1;
  while (i < open && !'{};)]'.includes(masked[i])) {
    const close = '(['.includes(masked[i]) ? closeOf(i) : undefined;
    i = (masked[i] === '<' ? afterAngles(source, i) : close && close + 1) ?? i + 1;
  }
  return i === open ? (keyword![0] === 'class' ? 'class' : 'type') : undefined;
}

function headerBefore(source: MaskedText, parameters: number): { before: string; line: string } {
  const { masked } = source;
  const last = codeEndBefore(masked, parameters) - 1;
  const nameEnd = (masked[last] === '>' ? beforeAngles(source, last, MAX_HEADER_SCAN) : undefined) ?? parameters;
  const before = masked.slice(Math.max(0, nameEnd - MAX_HEADER_SCAN), nameEnd);
  return { before, line: before.slice(before.lastIndexOf('\n') + 1) };
}

function isReturnType(source: MaskedText, open: number): boolean {
  const { masked } = source;
  const close = codeEndBefore(masked, codeEndBefore(masked, open) - 1) - 1;
  const parameters = masked[close] === ')' ? openOf(source, close) : undefined;
  if (parameters === undefined) {
    return false;
  }
  const { before, line } = headerBefore(source, parameters);
  const isMethod = METHOD_HEADER_RE.test(line) && !CALLED_IN_CASE_RE.test(line) && !TERNARY_BEFORE_RE.test(before.slice(0, before.length - line.length));
  return isMethod || FUNCTION_HEADER_RE.test(before);
}

function isInTypeList(source: MaskedText, angle: number, open: number, end: number): boolean {
  const { masked } = source;
  if (LOGICAL_RE.test(masked.slice(angle, open))) {
    return false;
  }
  const before = masked.slice(Math.max(0, angle - MAX_HEADER_SCAN), angle);
  const isMethod = () => !isInBlock(source, angle) && METHOD_HEADER_RE.test(before.slice(before.lastIndexOf('\n') + 1));
  const isDeclared = DECLARED_TYPE_RE.test(before) || FUNCTION_HEADER_RE.test(before) || isMethod();
  const nextType = isDeclared && matchesAt(AFTER_TYPE_PARAMETERS_RE, masked, end) ? NEXT_PARAMETER_RE : NEXT_ARGUMENT_RE;
  for (let from: number | undefined = angle + 1; from !== undefined; ) {
    const typeEnd = afterType(source, endAt(TYPE_PARAMETER_PREFIX_RE, masked, from) ?? from);
    if (typeEnd === undefined || typeEnd > open) {
      return typeEnd !== undefined;
    }
    from = endAt(nextType, masked, typeEnd);
  }
  return false;
}

function isTypeArgument(source: MaskedText, open: number): boolean {
  const { masked, closeOf, openAround } = source;
  const from = Math.max((openAround(open) ?? -1) + 1, open - MAX_HEADER_SCAN);
  for (let i = from; i < open; i++) {
    if ('([{'.includes(masked[i])) {
      i = closeOf(i) ?? open;
    } else if (masked[i] === '<' && isNameChar(masked[i - 1])) {
      const end = afterAngles(source, i);
      if (end !== undefined && end > open && isInTypeList(source, i, open, end)) {
        return true;
      }
    }
  }
  return false;
}

const classified = rememberedAt((source, open): BraceKind => {
  const untrimmed = source.masked.slice(Math.max(0, open - MAX_HEADER_SCAN), open);
  const before = untrimmed.trimEnd();
  if (/(?:=>|\b(?:else|try|do|finally))$/.test(before)) {
    return 'block';
  }
  const opened = typeOpenedAt(source, open, untrimmed);
  if (opened) {
    return opened;
  }
  const header = withoutBalancedBraces(before);
  const isBeforeArrow = matchesAt(ARROW_RE, source.masked, (source.closeOf(open) ?? source.masked.length) + 1);
  if (isBeforeArrow || TYPE_BEFORE_RE.test(before) || isAnnotated(source, open, header) || isInAlias(source, open, untrimmed) || isTypeArgument(source, open)) {
    return 'type';
  }
  return OBJECT_BODY_RE.test(header) && !CASE_RE.test(header) ? 'object' : 'block';
});

function kindOf(source: MaskedText, open: number): BraceKind | undefined {
  return source.masked[open] === '{' ? classified(source, open) : undefined;
}

function kindAround(source: MaskedText, at: number): BraceKind | undefined {
  const open = source.openAround(at);
  return open === undefined ? undefined : kindOf(source, open);
}

function isMember(source: MaskedText, at: number): boolean {
  const kind = kindAround(source, at);
  return kind === 'class' || kind === 'object';
}

const opensValue = rememberedAt(({ masked, openAround }, open): boolean => {
  const before = (at: number) => masked.slice(Math.max(0, at - MAX_HEADER_SCAN), at).trimEnd();
  const header = before(open);
  if (VALUE_BEFORE_RE.test(header) || VARIABLE_VALUE_RE.test(header)) {
    return true;
  }
  const outer = /[(,]$/.test(header) ? openAround(open) : undefined;
  return outer !== undefined && masked[outer] === '(' && (header.endsWith(',') || CALLED_RE.test(before(outer)));
});

function isInType(source: MaskedText, at: number): boolean {
  let open = source.openAround(at);
  if (open !== undefined && kindOf(source, open) === 'class') {
    return true;
  }
  for (let i = 0; open !== undefined && i < MAX_NEST; i++) {
    const kind = kindOf(source, open);
    if (kind === 'type') {
      return true;
    }
    if (kind === 'block' || kind === 'class' || opensValue(source, open)) {
      return false;
    }
    open = source.openAround(open);
  }
  return false;
}

function afterParameters(source: MaskedText, from: number): number | undefined {
  const { masked, closeOf } = source;
  const angles = masked[from] === '<' ? afterAngles(source, from) : from;
  const open = angles === undefined ? undefined : endAt(SPACE_RE, masked, angles);
  const close = open === undefined || masked[open] !== '(' ? undefined : closeOf(open);
  if (close === undefined) {
    return undefined;
  }
  const colon = endAt(PARAMETER_COLON_RE, masked, close + 1);
  return colon === undefined ? close + 1 : afterType(source, colon);
}

function followsStatement(source: MaskedText, start: number): boolean {
  const before = source.masked.slice(Math.max(0, start - MAX_HEADER_SCAN), start).trimEnd().slice(-1);
  return kindAround(source, start) === 'object' && !'{,'.includes(before);
}

function isStatement(source: MaskedText, name: string, start: number, end: number): boolean {
  const { masked } = source;
  if (/\s/.test(masked[end - 1]) || followsStatement(source, start)) {
    return true;
  }
  if (name !== 'catch') {
    const parameters = masked[end] === '<' ? afterAngles(source, end) : end;
    return parameters === undefined || !isParameterList(source, endAt(SPACE_RE, masked, parameters)!);
  }
  const last = masked.slice(Math.max(0, start - MAX_HEADER_SCAN), start).trimEnd().length + Math.max(0, start - MAX_HEADER_SCAN) - 1;
  const block = masked[last] === '}' ? openOf(source, last) : undefined;
  return block !== undefined && /(?<![\w$.])try\s*$/.test(masked.slice(Math.max(0, block - 20), block));
}

export function methodBody(source: MaskedText, { start, end, name }: { start: number; end: number; name: string }): number | undefined {
  const { masked } = source;
  const headerEnd = afterParameters(source, end);
  if (headerEnd === undefined) {
    return undefined;
  }
  const sameLine = endAt(SAME_LINE_BRACE_RE, masked, headerEnd);
  if (sameLine !== undefined && !CONTROL_FLOW.includes(name)) {
    return sameLine - 1;
  }
  if (CONTROL_FLOW.includes(name) && isStatement(source, name, start, end)) {
    return undefined;
  }
  const brace = sameLine ?? endAt(BRACE_RE, masked, headerEnd);
  return brace !== undefined && isMember(source, start) ? brace - 1 : undefined;
}

function functionBody(source: MaskedText, afterKeyword: number): BodyLocation {
  const { masked } = source;
  const signature = endAt(FUNCTION_NAME_RE, masked, afterKeyword)!;
  const headerEnd = afterParameters(source, signature);
  if (headerEnd === undefined) {
    return masked[signature] === '<' && afterAngles(source, signature) === undefined ? { end: lineEndOffset(masked, afterKeyword) } : afterKeyword;
  }
  const brace = endAt(BRACE_RE, masked, headerEnd);
  return brace === undefined ? { end: masked[headerEnd] === ';' ? headerEnd + 1 : headerEnd } : brace - 1;
}

function arrowBody(source: MaskedText, from: number): number | undefined {
  const { masked } = source;
  const afterAsync = endAt(ASYNC_RE, masked, from) ?? from;
  const headerEnd = '(<'.includes(masked[afterAsync] || ' ') ? afterParameters(source, afterAsync) : endAt(WORD_RE, masked, afterAsync);
  return headerEnd === undefined ? undefined : endAt(ARROW_RE, masked, headerEnd);
}

function assignedValue(source: MaskedText, end: number): number | undefined {
  const { masked } = source;
  const colon = endAt(COLON_RE, masked, end);
  const typed = colon === undefined ? end : afterType(source, colon);
  return typed === undefined ? undefined : endAt(ASSIGN_RE, masked, typed);
}

export function assignedArrow(source: MaskedText, { end }: { end: number }): number | undefined {
  const value = assignedValue(source, end);
  return value === undefined ? undefined : arrowBody(source, value);
}

export function assignedFunction(source: MaskedText, { end }: { end: number }): BodyLocation | undefined {
  const value = assignedValue(source, end);
  const afterKeyword = value === undefined ? undefined : endAt(FUNCTION_RE, source.masked, value);
  return afterKeyword === undefined ? undefined : functionBody(source, afterKeyword);
}

export function isClassField(source: MaskedText, start: number): boolean {
  return kindAround(source, start) === 'class';
}

function isInBlock(source: MaskedText, start: number): boolean {
  const kind = kindAround(source, start);
  return kind === undefined || kind === 'block';
}

function isParameter(source: MaskedText, start: number): boolean {
  const { masked, openAround, closeOf } = source;
  const open = openAround(start);
  const close = open === undefined || masked[open] !== '(' ? undefined : closeOf(open);
  if (open === undefined || close === undefined) {
    return false;
  }
  if (matchesAt(AFTER_PARAMETERS_RE, masked, close + 1)) {
    return true;
  }
  const { before, line } = headerBefore(source, open);
  return FUNCTION_HEADER_RE.test(before) || (METHOD_HEADER_RE.test(line) && kindAround(source, open) === 'class');
}

export function propertyFunction(source: MaskedText, { start, end }: { start: number; end: number }): BodyLocation | undefined {
  const { masked } = source;
  const colon = endAt(COLON_RE, masked, end);
  if (colon === undefined || isParameter(source, start) || TERNARY_BEFORE_RE.test(masked.slice(Math.max(0, start - 300), start))) {
    return undefined;
  }
  const value = endAt(SPACE_RE, masked, colon)!;
  const afterFunction = endAt(FUNCTION_RE, masked, value);
  if (afterFunction !== undefined) {
    return matchesAt(NAMED_RE, masked, afterFunction) && isInBlock(source, start) ? undefined : functionBody(source, afterFunction);
  }
  const body = arrowBody(source, value);
  return body !== undefined && matchesAt(SAME_LINE_BRACE_RE, masked, body) && !isInType(source, start) ? body : undefined;
}

export function declaredFunction(source: MaskedText, { start, end }: { start: number; end: number }): BodyLocation | undefined {
  const { masked } = source;
  const header = masked.slice(start, end);
  const isProperty = (header.includes('\n') && kindAround(source, start) === 'class') || (header.includes(':') && !isInBlock(source, start));
  return isProperty ? undefined : functionBody(source, end);
}
