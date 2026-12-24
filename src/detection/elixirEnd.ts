import { endAt, matchesAt } from './bodyBrace';
import { blockEndsOf } from './keywordBlocks';
import { MaskedText } from './maskedText';
import { allLetters } from './names';
import { BodyLocation } from './types';

const BLOCK_WORD = String.raw`(?<![\w@.:])(?:do|fn|end)(?![\w?!]|:(?!:))`;
const STOP_RE = allLetters(new RegExp(String.raw`[()[\]{};\n]|${BLOCK_WORD}`, 'g'));
const MACRO_RE = /[a-z]+/y;
const SPACES_RE = /\s*/y;
const OPERATOR_ATOM_RE = /(?<!:):[-+*/^@.\\~=|&<>!]+$/;
const ENDS_OPEN_RE = allLetters(/(?:[,=|&+*/^@~\\:<-]|(?<!\.)\.|[\w)\]}"'][ \t]*\.\.|(?<!>)>|(?<!>)>>>|~>>|(?<![\w?!])!|(?<![\w@.:])(?:and|or|in|not|when))$/);
const STARTS_WITH_OPERATOR_RE = allLetters(/\s*(?:[|=>*/,]|\.(?!\.\.)|<(?!<(?![<~]))|&&|!=|~>|::|--|->|\+\+|\\\\|\^\^\^|(?:and|or|in|when|do)(?![\w?!]|:(?!:))|not[ \t]+in(?!\w))/y);
const STARTS_WITH_DECLARATION_RE = allLetters(/\s*(?:def(?:p|n|np|macrop?|guardp?|delegate|module|protocol|impl)?(?:[ \t]+\S|\()|(?:test|describe)[ \t(]+"|@(?:doc|moduledoc|typedoc|spec|impl|type|typep|opaque|callback|macrocallback|tag|moduletag|describetag|deprecated|dialyzer)[ \t]+\S)/y);
const LONGEST_OPERATOR = 12;
const OPENS_ARGUMENTS_RE = /[ \t]*\(/y;
const BRACKET_OR_COMMA_RE = /[([{,]/g;
const BODY_ARGUMENT_RE = allLetters(/,\s*(?:\w+[?!]?:(?!:)|["[]|unquote\()/y);

const HOLDS_DECLARATIONS_RE = allLetters(/(?:defmodule|defprotocol|defimpl|describe)\b/y);
const DECLARATION_RE = allLetters(/[ \t]*(?:def\w*|describe|test)\b/y);

const DO_BLOCK_RE = allLetters(/\s*do(?![\w?!]|:(?!:))/y);
const DO_ARGUMENT_RE = allLetters(/(?<![\w@.:])do:(?!:)/);

const blockEnd = blockEndsOf(allLetters(new RegExp(BLOCK_WORD, 'g')), DECLARATION_RE);
const knownEnds = new WeakMap<MaskedText, Map<number, number | undefined>>();

function codeEndBefore(masked: string, at: number): number {
  let end = at;
  while (end > 0 && ' \t\r\n'.includes(masked[end - 1])) {
    end--;
  }
  return end;
}

function continuesAfter(masked: string, lineBreak: number): boolean {
  if (matchesAt(STARTS_WITH_OPERATOR_RE, masked, lineBreak)) {
    return true;
  }
  const end = codeEndBefore(masked, lineBreak);
  const last = masked.slice(Math.max(0, end - LONGEST_OPERATOR), end);
  return ENDS_OPEN_RE.test(last) && !OPERATOR_ATOM_RE.test(last) && !matchesAt(STARTS_WITH_DECLARATION_RE, masked, lineBreak);
}

function statementEnd(source: MaskedText, start: number, from: number, lineBreaks: number[]): number | undefined {
  const { masked, closeOf, isInString } = source;
  const known = knownEnds.get(source);
  let at = from;
  for (;;) {
    STOP_RE.lastIndex = at;
    const stop = STOP_RE.exec(masked);
    if (!stop) {
      return codeEndBefore(masked, masked.length);
    }
    const { 0: found, index } = stop;
    if (found === 'do') {
      return blockEnd(source, index, start, matchesAt(HOLDS_DECLARATIONS_RE, masked, start));
    }
    if (found === '\n' && known?.has(index)) {
      return known.get(index);
    }
    if (found === '\n' && (isInString(index) || continuesAfter(masked, index))) {
      lineBreaks.push(index);
      at = endAt(SPACES_RE, masked, index)!;
      continue;
    }
    const isNested = found === 'fn' || '([{'.includes(found);
    if (!isNested) {
      return codeEndBefore(masked, index);
    }
    const end = found === 'fn' ? blockEnd(source, index, start, false) : closeOf(index);
    if (end === undefined) {
      return undefined;
    }
    at = found === 'fn' ? end : end + 1;
  }
}

function callsFunctionWithSameName({ masked, closeOf }: MaskedText, macroEnd: number): boolean {
  const from = endAt(OPENS_ARGUMENTS_RE, masked, macroEnd);
  const close = from === undefined ? undefined : closeOf(from - 1);
  if (close === undefined) {
    return false;
  }
  BRACKET_OR_COMMA_RE.lastIndex = from!;
  for (let found = BRACKET_OR_COMMA_RE.exec(masked); found && found.index < close; found = BRACKET_OR_COMMA_RE.exec(masked)) {
    if (found[0] === ',') {
      return !matchesAt(BODY_ARGUMENT_RE, masked, found.index);
    }
    BRACKET_OR_COMMA_RE.lastIndex = closeOf(found.index) ?? close;
  }
  return false;
}

export function elixirFunctionBody(source: MaskedText, found: { start: number; end: number }): BodyLocation | undefined {
  return callsFunctionWithSameName(source, endAt(MACRO_RE, source.masked, found.start) ?? found.end) ? undefined : elixirBody(source, found);
}

export function elixirTestBody(source: MaskedText, found: { start: number; end: number }): BodyLocation | undefined {
  const { masked, closeOf } = source;
  const from = endAt(OPENS_ARGUMENTS_RE, masked, endAt(MACRO_RE, masked, found.start) ?? found.end);
  const close = from === undefined ? undefined : closeOf(from - 1);
  const hasBody = close === undefined || matchesAt(DO_BLOCK_RE, masked, close + 1) || DO_ARGUMENT_RE.test(masked.slice(from, close));
  return hasBody ? elixirBody(source, found) : undefined;
}

export function elixirBody(source: MaskedText, { start, end }: { start: number; end: number }): BodyLocation {
  const lineBreaks: number[] = [];
  const found = statementEnd(source, start, endAt(MACRO_RE, source.masked, start) ?? end, lineBreaks);
  const known = knownEnds.get(source) ?? new Map<number, number | undefined>();
  lineBreaks.forEach((lineBreak) => known.set(lineBreak, found));
  knownEnds.set(source, known);
  return found === undefined ? end : { end: found };
}
