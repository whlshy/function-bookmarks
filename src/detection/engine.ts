import { findBlockEnd } from './blockEnd';
import { handlersEnd, headerBraces, matchesAt, MAX_HEADER_SCAN } from './bodyBrace';
import { lineEndOffset } from './lines';
import { ShortenedText, shortenLongGaps } from './longGaps';
import { maskText, syntaxForLanguage } from './mask';
import { opensBrace, SHARED_BRACES, sharedDepth } from './mask/common';
import { firstIndexFrom, MaskedText, maskForRanges, withMaskedText } from './maskedText';
import { execAt, matchesOf } from './matches';
import { allLetters, isAscii, withAllLetters, withAsciiLetters } from './names';
import { findJsxEnd, startsElement } from './jsxEnd';
import { rubyEnd } from './rubyEnd';
import { scalaEnd } from './scalaEnd';
import { findShellEnd } from './shellEnd';
import { DetectedSymbol, DetectionResult, DetectionRule, RuleError, Syntax } from './types';

const WHERE_RE = allLetters(/^where\b/);
const INLINE_END_RE = allLetters(/(?:^|[;\s])end\b/);
const END_LINE_RE = allLetters(/^\s*end\b/);
const CLAUSE_LINE_RE = allLetters(/^\s*(?:(?:rescue|ensure|else)\b|(?:catch|after)\s*$)/);
const ENDS_WITH_OPERATOR_RE = /(?:=>|&&|\|\||\?\?|[^+]\+|[^-]-|[*%^&|:=./]|\s[?<>])$/;
const STARTS_WITH_OPERATOR_RE = /\s*(?:=>|\?\.|\.(?!\.)|->|&&|\|\||\?[?:]|(?:[-+*/%?:<>]|[=!<>]==?)(?=\s))/y;
const TYPE_CONTINUES_RE = allLetters(/^\s*(?:extends\b|with\b|derives\b|\{|=(?![=>]))/);

export interface DetectOptions {
  isApplicable?: (rule: DetectionRule) => boolean;
}

interface Compiled {
  rule: DetectionRule;
  start: RegExp;
  end?: RegExp;
}

interface RawSymbol {
  name: string;
  rule: DetectionRule;
  startOffset: number;
  endOffset: number;
  nameOffset: number;
  nameLength: number;
  braceSearchedFrom?: number;
  sharesBody?: boolean;
  sharedFrom?: number;
  constructs?: 'any class' | 'class around' | 'own class';
  target?: string;
  level?: number;
  children: RawSymbol[];
}

const regexCache = new Map<string, RegExp | Error>();

function compile(source: string, flags: string): RegExp | Error {
  const key = `${flags}/${source}`;
  let re = regexCache.get(key);
  if (!re) {
    try {
      re = new RegExp(source, flags);
    } catch (e) {
      re = e instanceof Error ? e : new Error(String(e));
    }
    regexCache.set(key, re);
  }
  return re;
}

function buildFlags(rule: DetectionRule): string {
  const set = new Set(('gmd' + (rule.flags ?? '')).split(''));
  set.delete('y');
  return [...set].join('');
}

type CompiledRule = Omit<Compiled, 'rule'> | { error: string };

const compiledForAscii = new WeakMap<DetectionRule, CompiledRule>();
const compiledForAllLetters = new WeakMap<DetectionRule, CompiledRule>();

function compileRule(rule: DetectionRule, onlyAscii: boolean): CompiledRule {
  const flags = buildFlags(rule);
  const letters = !rule.allLetters ? (source: string) => source : onlyAscii ? withAsciiLetters : withAllLetters;
  const start = compile(letters(rule.pattern), flags);
  if (start instanceof Error) {
    return { error: `pattern: ${start.message}` };
  }
  if (rule.body !== 'embedded' && !rule.nameTemplate && !/\(\?<name>/.test(rule.pattern)) {
    return { error: 'pattern must contain a (?<name>...) group or set nameTemplate' };
  }
  if (rule.body !== 'pair' && rule.body !== 'embedded') {
    return { start };
  }
  if (!rule.end) {
    return { error: `body "${rule.body}" requires "end"` };
  }
  const end = compile(letters(rule.end), flags);
  if (end instanceof Error) {
    return { error: `end: ${end.message}` };
  }
  if (rule.body === 'embedded' && !rule.embeddedLanguage) {
    return { error: 'body "embedded" requires "embeddedLanguage"' };
  }
  return { start, end };
}

function compileRules(rules: DetectionRule[], text: string, masked: string, errors: RuleError[]): Compiled[] {
  const out: Compiled[] = [];
  const isMaskedAscii = isAscii(masked);
  for (const rule of rules) {
    const onlyAscii = isMaskedAscii && (!rule.matchRaw || isAscii(text));
    const compiledRules = onlyAscii ? compiledForAscii : compiledForAllLetters;
    let compiled = compiledRules.get(rule);
    if (!compiled) {
      compiled = compileRule(rule, onlyAscii);
      compiledRules.set(rule, compiled);
    }
    if ('error' in compiled) {
      errors.push({ ruleId: rule.id, message: compiled.error });
    } else {
      out.push({ rule, ...compiled });
    }
  }
  return out;
}

function braceEnd({ masked, closeOf }: MaskedText, open: number): number {
  const close = closeOf(open);
  return close === undefined ? masked.length : close + 1;
}

function expressionContinues(masked: string, lineBreak: number): boolean {
  const before = masked.slice(Math.max(0, lineBreak - MAX_HEADER_SCAN), lineBreak).trimEnd();
  STARTS_WITH_OPERATOR_RE.lastIndex = lineBreak;
  return ENDS_WITH_OPERATOR_RE.test(before.slice(-3)) || STARTS_WITH_OPERATOR_RE.test(masked);
}

const ENDS_WITH_SEMICOLON: readonly Syntax[] = ['csharp', 'dart'];

function statementContinues(source: MaskedText, matchStart: number, lineBreak: number): boolean {
  const next = nextCodeLine(source.masked, lineBreak + 1);
  return next !== undefined && ('{('.includes(source.masked.slice(next, lineEndOffset(source.masked, next)).trimStart()[0]) || deeperThan(source, matchStart)(next));
}

const STATEMENT_NEXT_RE = allLetters(/^\s*(?:(?:export|const|let|var|return|if|for|while|switch|throw|try)(?![\w$])|import(?![\w$]|\s*[(.]))/);
const MAX_LOOK_AHEAD = 200;
const TYPE_DEFINED_RE = /[ \t]*(?:=(?![=>])|&|with(?![\w$]))/y;
const ARROW_IN_TYPES: readonly Syntax[] = ['c', 'jsx'];

function findBraceEnd(source: MaskedText, syntax: Syntax, matchStart: number, matchEnd: number, optionalBody = false): number {
  const { masked, closeOf, isInString } = source;
  const from = masked[matchEnd - 1] === '(' ? (closeOf(matchEnd - 1) ?? matchEnd - 1) + 1 : matchEnd;
  const startsInBody = masked.slice(Math.max(0, from - 2), from) === '=>';
  const isJavascript = ARROW_IN_TYPES.includes(syntax);
  const isInHeader = startsInBody ? () => false : headerBraces(source, syntax, from);
  const continues = (lineBreak: number) => expressionContinues(masked, lineBreak) || (ENDS_WITH_SEMICOLON.includes(syntax) && statementContinues(source, matchStart, lineBreak));
  let afterArrow = startsInBody;
  let exprStarted = false;
  let limit = from + MAX_HEADER_SCAN;
  for (let i = from; i < limit && i <= masked.length; i++) {
    const c = masked[i] ?? '\n';
    if (c === ' ') {
      limit++;
      continue;
    }
    if (c === '(' || c === '[' || (c === '{' && (exprStarted || (afterArrow && !isJavascript) || isInHeader(i)))) {
      const close = closeOf(i);
      if (close === undefined) {
        break;
      }
      exprStarted ||= afterArrow;
      limit += close - i;
      i = close;
      continue;
    }
    if (opensBrace(c)) {
      const end = braceEnd(source, i);
      return syntax === 'cpp' && masked.startsWith('try', from) ? handlersEnd(source, end) : end;
    }
    if (c === ';') {
      return i + 1;
    }
    if (c === '}') {
      return i;
    }
    if (c === '=' && masked[i + 1] === '>') {
      afterArrow = startsInBody || !isJavascript;
      i++;
      continue;
    }
    if (optionalBody && c === '=' && masked[i + 1] !== '=' && !'=!<>'.includes(masked[i - 1] ?? '')) {
      afterArrow = true;
      continue;
    }
    if (c === '\n') {
      if (isInString(i)) {
        continue;
      }
      if (exprStarted ? !continues(i) : syntax === 'go' || (afterArrow && isJavascript && STATEMENT_NEXT_RE.test(masked.slice(i, i + MAX_LOOK_AHEAD)))) {
        return i;
      }
      if (optionalBody && !afterArrow && !masked.slice(Math.max(from, i - MAX_HEADER_SCAN), i).trimEnd().endsWith(',')) {
        const next = nextCodeLine(masked, i + 1);
        const rest = next === undefined ? '' : masked.slice(next, next + 200).trimStart();
        if (!rest.startsWith('{') && !rest.startsWith(':') && !WHERE_RE.test(rest)) {
          return i;
        }
      }
      continue;
    }
    const elementEnd = afterArrow && c === '<' && syntax === 'jsx' && (!exprStarted || startsElement(masked, i)) ? findJsxEnd(source, i) : undefined;
    if (elementEnd !== undefined) {
      exprStarted = true;
      limit += elementEnd - i;
      i = elementEnd - 1;
      continue;
    }
    if (afterArrow && c !== '\t' && c !== '\r') {
      exprStarted = true;
    }
  }
  return lineEndOffset(masked, from);
}

function findCallEnd(masked: string, from: number): number {
  let depth = 1;
  for (let i = from; i < masked.length; i++) {
    const c = masked[i];
    if (c === '(' || c === '[' || c === '{') {
      depth++;
    } else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) {
        return i + 1;
      }
    }
  }
  return masked.length;
}

export function renderNameTemplate(template: string, groups: Record<string, string | undefined>): string {
  return template
    .replace(/\$\{(\w+)(:upper)?(?:\|([^}]*))?\}/g, (_m, g: string, upper: string | undefined, def: string | undefined) => {
      const v = groups[g]?.trim();
      const value = v ? v : (def ?? '');
      return upper ? value.toUpperCase() : value;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function findIndentEnd(source: MaskedText, matchStart: number, from: number): number {
  const { masked, closeOf } = source;
  let colon = -1;
  let limit = from + MAX_HEADER_SCAN;
  for (let i = from; i < limit && i < masked.length; i++) {
    const c = masked[i];
    if (c === ' ') {
      limit++;
    } else if (c === '\n' && !source.isContinued(i + 1, matchStart)) {
      break;
    } else if (c === '(' || c === '[' || c === '{') {
      const close = closeOf(i);
      if (close === undefined) {
        break;
      }
      limit += close - i;
      i = close;
    } else if (c === ':') {
      colon = i;
      break;
    }
  }
  if (colon === -1) {
    return lineEndOffset(masked, from);
  }
  const headerLineEnd = lineEndOffset(masked, colon);
  if (masked.slice(colon + 1, headerLineEnd).trim() !== '') {
    return blockLinesEnd(source, headerLineEnd, matchStart, () => false).end;
  }
  return blockLinesEnd(source, headerLineEnd, matchStart, deeperThan(source, matchStart)).end;
}

const SQL_BEGIN_NOT_BLOCK = allLetters(/^[ \t]+(?:TRAN|TRANSACTION|WORK|DISTRIBUTED|DEFERRED|IMMEDIATE|EXCLUSIVE)\b|^[ \t]*;/i);
const SQL_ROUTINE_RE = allLetters(/\b(?:FUNCTION|PROCEDURE|PROC|TRIGGER|PACKAGE)\b/i);

interface StatementContext {
  delims: { offset: number; delim: string }[];
  hasGo: boolean;
  hasSlash: boolean;
  regexes: Map<string, RegExp>;
}

function buildStatementContext(masked: string): StatementContext {
  const delims: { offset: number; delim: string }[] = [];
  for (const m of masked.matchAll(/^[ \t]*DELIMITER[ \t]+(\S+)/gim)) {
    delims.push({ offset: m.index! + m[0].length, delim: m[1] });
  }
  return {
    delims,
    hasGo: /^[ \t]*GO[ \t]*(?:;[ \t]*)?\r?$/im.test(masked),
    hasSlash: /^[ \t]*\/[ \t]*\r?$/m.test(masked),
    regexes: new Map(),
  };
}

function delimiterAt(delims: { offset: number; delim: string }[], matchStart: number): string {
  if (!delims.length || delims[0].offset > matchStart) {
    return ';';
  }
  let lo = 0;
  let hi = delims.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (delims[mid].offset <= matchStart) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return delims[lo].delim;
}

function statementRegex(ctx: StatementContext, delim: string): RegExp {
  let re = ctx.regexes.get(delim);
  if (!re) {
    const escaped = delim.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    re = new RegExp(
      withAllLetters(String.raw`\b(BEGIN|CASE|END)\b(?:[ \t]+(IF|LOOP|WHILE|REPEAT|FOR|CASE)\b)?|^([ \t]*GO[ \t]*(?:;[ \t]*)?)\r?$|^([ \t]*\/[ \t]*)\r?$`) +
        `|(${escaped})|` +
        withAllLetters(String.raw`^[ \t]*((?:CREATE|ALTER)(?:[ \t]+OR[ \t]+(?:ALTER|REPLACE))?[ \t]+(?:VIEW|PROC|PROCEDURE|FUNCTION|TRIGGER)\b)`),
      'gim',
    );
    ctx.regexes.set(delim, re);
  }
  return re;
}

function findStatementEnd(masked: string, matchStart: number, matchEnd: number, ctx: StatementContext): number {
  const delim = delimiterAt(ctx.delims, matchStart);
  const goSep = delim === ';' && ctx.hasGo;
  const slashSep = delim === ';' && ctx.hasSlash;
  const routine = SQL_ROUTINE_RE.test(masked.slice(matchStart, matchEnd));
  const re = statementRegex(ctx, delim);
  re.lastIndex = matchEnd;
  let depth = 0;
  let lastDelimEnd: number | undefined;
  for (let m = re.exec(masked); m; m = re.exec(masked)) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    const word = m[1]?.toUpperCase();
    if (word === 'BEGIN') {
      if (!SQL_BEGIN_NOT_BLOCK.test(masked.slice(m.index + 5, m.index + 30))) {
        depth++;
      }
    } else if (word === 'CASE') {
      depth++;
    } else if (word === 'END') {
      const suffix = m[2]?.toUpperCase();
      if (!suffix || suffix === 'CASE') {
        depth = Math.max(0, depth - 1);
      }
    } else if (m[3] !== undefined) {
      if (goSep) {
        return m.index;
      }
    } else if (m[4] !== undefined) {
      if (slashSep) {
        return m.index;
      }
    } else if (m[5] !== undefined) {
      if (goSep && depth === 0) {
        lastDelimEnd = m.index + m[5].length;
      }
      if (goSep || depth > 0 || (slashSep && routine)) {
        continue;
      }
      return m.index + m[5].length;
    } else if (m[6] !== undefined) {
      if (goSep && depth === 0) {
        return lastDelimEnd ?? m.index;
      }
    }
  }
  return masked.length;
}

function baseIndent({ masked, indentAt }: MaskedText, matchStart: number): number {
  return indentAt(masked.lastIndexOf('\n', matchStart) + 1);
}

function deeperThan(source: MaskedText, matchStart: number): (lineStart: number) => boolean {
  const base = baseIndent(source, matchStart);
  return (lineStart) => source.indentAt(lineStart) > base;
}

function closingEndLine(source: MaskedText, matchStart: number, lineStart: number): number | undefined {
  const { masked, indentAt } = source;
  const lineEnd = lineEndOffset(masked, lineStart);
  return indentAt(lineStart) === baseIndent(source, matchStart) && END_LINE_RE.test(masked.slice(lineStart, lineEnd)) ? lineEnd : undefined;
}

function findEndKeywordEnd(source: MaskedText, syntax: Syntax, matchStart: number, from: number): number {
  const { masked } = source;
  const headerEnd = lineEndOffset(masked, from);
  const paired = syntax === 'ruby' ? rubyEnd(source, matchStart, from) : undefined;
  if (typeof paired === 'object') {
    return blockLinesEnd(source, paired.expressionEnd, matchStart, deeperThan(source, matchStart)).end;
  }
  if (paired !== undefined || INLINE_END_RE.test(masked.slice(from, headerEnd))) {
    return paired ?? headerEnd;
  }
  const base = baseIndent(source, matchStart);
  const isInside = (lineStart: number) => {
    const indent = source.indentAt(lineStart);
    return indent > base || (indent === base && CLAUSE_LINE_RE.test(masked.slice(lineStart, lineEndOffset(masked, lineStart))));
  };
  const { end, next } = blockLinesEnd(source, headerEnd, matchStart, isInside);
  return (next !== undefined ? closingEndLine(source, matchStart, next) : undefined) ?? end;
}

function blockLinesEnd(
  { masked, isContinued }: MaskedText,
  headerEnd: number,
  blockStart: number,
  belongs: (lineStart: number) => boolean,
): { end: number; next?: number } {
  let end = headerEnd;
  let joined = true;
  for (let pos = headerEnd + 1; pos < masked.length; ) {
    const lineEnd = lineEndOffset(masked, pos);
    if (isContinued(pos, blockStart)) {
      end = joined ? lineEnd : end;
    } else if (masked.slice(pos, lineEnd).trim() === '') {
      joined = false;
    } else if (belongs(pos)) {
      end = lineEnd;
      joined = true;
    } else {
      return { end, next: pos };
    }
    pos = lineEnd + 1;
  }
  return { end };
}

function findIndentBlockEnd(source: MaskedText, matchStart: number, matchEnd: number, tabOnly: boolean): number {
  const { masked } = source;
  const headerEnd = lineEndOffset(masked, Math.max(matchStart, matchEnd - 1));
  return tabOnly
    ? blockLinesEnd({ ...source, isContinued: () => false }, headerEnd, matchStart, (lineStart) => masked[lineStart] === '\t').end
    : blockLinesEnd(source, headerEnd, matchStart, deeperThan(source, matchStart)).end;
}

function nextCodeLine(masked: string, lineStart: number): number | undefined {
  let pos = lineStart;
  while (pos < masked.length) {
    const lineEnd = lineEndOffset(masked, pos);
    if (masked.slice(pos, lineEnd).trim() !== '') {
      return pos;
    }
    pos = lineEnd + 1;
  }
  return undefined;
}

function findBraceOrIndentEnd(source: MaskedText, matchStart: number, from: number): number {
  const { masked, closeOf, isInString } = source;
  const isDeeper = deeperThan(source, matchStart);
  let limit = from + MAX_HEADER_SCAN;
  for (let i = from; i < limit && i <= masked.length; i++) {
    const c = masked[i] ?? '\n';
    if (c === ' ') {
      limit++;
      continue;
    }
    if (c === '(' || c === '[') {
      const close = closeOf(i);
      if (close === undefined) {
        break;
      }
      limit += close - i;
      i = close;
      continue;
    }
    if (c === '{') {
      const end = braceEnd(source, i);
      if (!matchesAt(TYPE_DEFINED_RE, masked, end)) {
        return end;
      }
      limit += end - i;
      i = end - 1;
      continue;
    }
    if (c === ';' || c === '}') {
      return i;
    }
    if (c !== '\n') {
      continue;
    }
    if (isInString(i)) {
      continue;
    }
    const next = nextCodeLine(masked, i + 1);
    if (next === undefined) {
      return i;
    }
    if (TYPE_CONTINUES_RE.test(masked.slice(next, lineEndOffset(masked, next)))) {
      i = next - 1;
      continue;
    }
    if (!isDeeper(next)) {
      return i;
    }
    const { end } = blockLinesEnd(source, i, matchStart, isDeeper);
    const after = nextCodeLine(masked, end + 1);
    return (after !== undefined ? closingEndLine(source, matchStart, after) : undefined) ?? end;
  }
  return lineEndOffset(masked, from);
}

function findPairEnd(masked: string, c: Compiled, from: number): number {
  let depth = 1;
  let pos = from;
  while (pos <= masked.length) {
    const s = execAt(c.start, masked, pos);
    const e = execAt(c.end!, masked, pos);
    if (!e) {
      return lineEndOffset(masked, from);
    }
    if (s && s.index < e.index) {
      depth++;
      pos = s.index + Math.max(1, s[0].length);
      continue;
    }
    depth--;
    const after = e.index + Math.max(1, e[0].length);
    if (depth === 0) {
      return after;
    }
    pos = after;
  }
  return lineEndOffset(masked, from);
}

function leadingWhitespace(s: string): number {
  const m = /^\s*/.exec(s);
  return m ? m[0].length : 0;
}

const statementContexts = new WeakMap<MaskedText, StatementContext>();

function statementContextOf(source: MaskedText): StatementContext {
  let context = statementContexts.get(source);
  if (!context) {
    context = buildStatementContext(source.masked);
    statementContexts.set(source, context);
  }
  return context;
}

function endOfBody(source: MaskedText, shortened: ShortenedText, syntax: Syntax, c: Compiled, matchStart: number, matchEnd: number): number {
  const { masked } = source;
  switch (c.rule.body) {
    case 'brace':
      return syntax === 'shell' ? findShellEnd(source, matchEnd) : findBraceEnd(source, syntax, matchStart, matchEnd, c.rule.optionalBody === true);
    case 'indent':
      return findIndentEnd(source, matchStart, matchEnd);
    case 'pair':
      return shortened.toOriginal(findPairEnd(shortened.text, c, shortened.fromOriginal(matchEnd)));
    case 'end':
      return findEndKeywordEnd(source, syntax, matchStart, matchEnd);
    case 'statement':
      return findStatementEnd(masked, matchStart, matchEnd, statementContextOf(source));
    case 'indentBlock':
      return findIndentBlockEnd(source, matchStart, matchEnd, syntax === 'makefile');
    case 'braceOrIndent':
      return (syntax === 'scala' ? scalaEnd(source, matchStart, matchEnd) : undefined) ?? findBraceOrIndentEnd(source, matchStart, matchEnd);
    case 'blockEnd':
      return findBlockEnd(source, syntax, matchStart, matchEnd, c.rule.optionalBody === true);
    case 'call':
      return findCallEnd(masked, matchEnd);
    case 'heading':
      return lineEndOffset(masked, matchEnd);
    default:
      return lineEndOffset(masked, matchEnd);
  }
}

function maskFor(text: string, syntax: Syntax): MaskedText {
  return maskForRanges(text, (t) => maskText(t, syntax), syntax === 'haskell' || syntax === 'fsharp');
}

function collect(
  text: string,
  source: MaskedText,
  offset: number,
  languageId: string,
  syntax: Syntax,
  allRules: DetectionRule[],
  options: DetectOptions,
  errors: RuleError[],
  depth: number,
): RawSymbol[] {
  let { masked } = source;
  const rules = allRules.filter(
    (r) => r.enabled !== false && r.languages.includes(languageId) && (options.isApplicable?.(r) ?? true),
  );
  const out: RawSymbol[] = [];

  for (const c of compileRules(rules.filter((r) => r.body === 'embedded'), text, masked, errors)) {
    if (depth > 2) {
      break;
    }
    const lang = c.rule.embeddedLanguage!;
    const regionSyntax = syntaxForLanguage(lang);
    const matches = [...matchesOf(c.start, masked)];
    if (!matches.length) {
      continue;
    }
    const parts: string[] = [];
    let pos = 0;
    for (const m of matches) {
      const regionStart = m.index! + m[0].length;
      if (regionStart < pos) {
        parts.push(masked.slice(pos));
        masked = parts.join('');
        parts.length = 0;
        pos = 0;
      }
      const e = execAt(c.end!, masked, regionStart);
      const regionEnd = e ? e.index : masked.length;
      const regionText = text.slice(regionStart, regionEnd);
      const region = maskFor(regionText, regionSyntax);
      parts.push(masked.slice(pos, regionStart), region.masked);
      pos = regionEnd;
      out.push(
        ...collect(regionText, region, offset + regionStart, lang, regionSyntax, allRules, options, errors, depth + 1),
      );
    }
    parts.push(masked.slice(pos));
    masked = parts.join('');
  }

  source = withMaskedText(source, masked);
  const shortened = shortenLongGaps(masked);
  const sharedEnds = sharedEndsIn(source);
  const branchesEnd = sharedEnds.size ? branchesEndFinder(text) : () => undefined;
  const region = { text, source, shortened, offset, syntax, sharedEnds, branchesEnd };
  const matchesInMasked = matchesOnce(shortened);
  let matchesInRaw: ((re: RegExp) => RegExpExecArray[]) | undefined;
  let shortenedRaw: ShortenedText | undefined;
  for (const c of compileRules(rules.filter((r) => r.body !== 'embedded'), text, masked, errors)) {
    if (c.rule.matchRaw) {
      shortenedRaw ??= shortenLongGaps(text);
      matchesInRaw ??= matchesOnce(shortenedRaw);
      out.push(...symbolsOfRule(region, c, shortenedRaw, matchesInRaw(c.start)));
    } else {
      out.push(...symbolsOfRule(region, c, shortened, matchesInMasked(c.start)));
    }
  }
  endUnfinishedAtHeader(out, region);
  return out;
}

const ACCESS_RE = allLetters(/(?<!\w)(?:public|protected|private|internal)[ \t]/);
const BRANCHING_RE = /^[ \t]*#[ \t]*(if|ifdef|ifndef|endif)\b/gm;
const SHARED_BRACE_RE = new RegExp(`[${SHARED_BRACES}]`, 'g');
const ENDS_IN_HEADER_RE = allLetters(/(?:[,&|=.<(]|(?<!(?<!\w)(?:public|private|protected|signals|slots|Q_SIGNALS|Q_SLOTS)[ \t]*):|(?<!\w)(?:extends|implements|permits|throws|where|with))(?:\s*@[\w.]+(?:\([^()]*\))?)*\s*$/);
const CONTINUES_HEADER_RE = allLetters(/\s*(?:[;:,=>(+]|(?:where|with|extends|implements)(?!\w))/y);
const ENDS_WITHOUT_BODY: readonly Syntax[] = ['cpp', 'c', 'rust', 'csharp', 'dart', 'shader'];
const MAX_HEADER_LENGTH = 1000;
const ARROW_VALUE_RE = /=>\s*\S/y;
const ARROW_BODIES: readonly Syntax[] = ['csharp', 'dart'];
const BODY_AFTER_HEADER: readonly Syntax[] = ['cpp', 'rust', 'go', 'java', 'groovy', 'csharp', 'php', 'proto', 'dart', 'shader'];
const CLASS_BODY_AFTER_HEADER: readonly Syntax[] = ['c', 'jsx'];

function endUnfinishedAtHeader(symbols: readonly RawSymbol[], region: Region): void {
  const { source, offset, syntax } = region;
  const endsAtFirstMember = firstMemberFinder(region);
  const unopenedEnd = unopenedEndFinder(symbols, region);
  const sameBody = new Map<number, RawSymbol[]>();
  for (const s of symbols) {
    if (s.rule.body === 'brace' && (BODY_AFTER_HEADER.includes(syntax) || (CLASS_BODY_AFTER_HEADER.includes(syntax) && s.rule.kind === 'class'))) {
      if (s.rule.kind === 'class' && endsAtFirstMember(s)) {
        s.endOffset = unopenedEnd(s) ?? s.endOffset;
      }
      const group = sameBody.get(s.endOffset);
      group?.push(s);
      sameBody.set(s.endOffset, group ?? [s]);
    }
  }
  const groups = [...sameBody.values()].filter((group) => group.length > 1).map((group) => group.sort((a, b) => a.startOffset - b.startOffset));
  const endAtNext = (group: readonly RawSymbol[], isDeclaration: (n: RawSymbol) => boolean) => {
    const starting = group.filter(isDeclaration);
    for (const s of group) {
      const { braceSearchedFrom: from = Infinity } = s;
      let i = firstFrom(starting, from);
      while (starting[i]?.nameOffset === s.nameOffset) {
        i++;
      }
      if (starting[i] && !hasBodyBefore(region, s, starting[i].startOffset)) {
        s.endOffset = unopenedEnd(s) ?? offset + headerLineEnd(source, s.nameOffset + s.nameLength - offset);
      }
    }
  };
  const isNamedLater = (n: RawSymbol) => n.nameOffset > n.startOffset && !(n.rule.isConstructor && continuesHeader(region, n));
  groups.forEach((group) => endAtNext(group, isNamedLater));
  const withConstructors = groups.filter((group) => group.some((n) => n.rule.isConstructor && !isNamedLater(n)));
  if (withConstructors.length) {
    const classAround = classFinder(symbols, region);
    withConstructors.forEach((group) => endAtNext(group, (n) => isNamedLater(n) || (!!n.rule.isConstructor && !continuesHeader(region, n) && constructs(classAround(n), n))));
  }
}

function continuesHeader({ source, offset }: Region, { startOffset }: RawSymbol): boolean {
  const start = startOffset - offset;
  return ENDS_IN_HEADER_RE.test(source.masked.slice(Math.max(0, start - MAX_LOOK_AHEAD), start));
}

function firstFrom(inOrder: readonly RawSymbol[], offset: number): number {
  let low = 0;
  let high = inOrder.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (inOrder[middle].startOffset < offset) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

function classFinder(symbols: readonly RawSymbol[], region: Region): (inside: RawSymbol) => RawSymbol | undefined {
  const classes = symbols.filter((s) => s.rule.kind === 'class').sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  const outer = new Map<RawSymbol, RawSymbol | undefined>();
  const around = (last: RawSymbol | undefined, offset: number) => {
    let found = last;
    while (found && found.endOffset <= offset) {
      found = outer.get(found);
    }
    return found;
  };
  classes.forEach((c, i) => outer.set(c, around(classes[i - 1], c.startOffset)));
  return (inside) => {
    let found = around(classes[firstFrom(classes, inside.startOffset) - 1], inside.startOffset);
    while (found && found.endOffset === inside.endOffset && !hasBodyBefore(region, found, inside.startOffset)) {
      found = around(outer.get(found), inside.startOffset);
    }
    return found;
  };
}

function hasBodyBefore({ source: { masked, closeOf }, syntax, offset }: Region, { braceSearchedFrom = Infinity }: RawSymbol, nextOffset: number): boolean {
  const from = braceSearchedFrom - offset;
  const to = nextOffset - offset;
  const hasArrowBodies = ARROW_BODIES.includes(syntax);
  for (let i = masked[from - 1] === '(' ? from - 1 : from; i < to; i++) {
    const close = '(['.includes(masked[i]) || opensBrace(masked[i]) ? (closeOf(i) ?? masked.length) : undefined;
    if ((opensBrace(masked[i]) && close! >= to) || (hasArrowBodies && matchesAt(ARROW_VALUE_RE, masked, i) && ARROW_VALUE_RE.lastIndex <= to)) {
      return true;
    }
    i = close ?? i;
  }
  return false;
}

function firstMemberFinder({ source: { masked, closeOf }, syntax, offset }: Region): (type: RawSymbol) => boolean {
  const continued = new Map<number, boolean>();
  const continuesAfter = (lineBreak: number) => {
    const known = continued.get(lineBreak);
    const found = known ?? (matchesAt(CONTINUES_HEADER_RE, masked, lineBreak) || ENDS_IN_HEADER_RE.test(masked.slice(Math.max(0, lineBreak - MAX_LOOK_AHEAD), lineBreak)));
    continued.set(lineBreak, found);
    return found;
  };
  return ({ nameOffset, nameLength, endOffset }) => {
    const from = nameOffset + nameLength - offset;
    const end = endOffset - offset - 1;
    if (masked[end] !== ';') {
      return false;
    }
    for (let i = from, length = 0; i < end; i++, length++) {
      if (masked[i] === '\n' && (length > MAX_HEADER_LENGTH || !ENDS_WITHOUT_BODY.includes(syntax) || !continuesAfter(i))) {
        return true;
      }
      i = '(['.includes(masked[i]) ? (closeOf(i) ?? i) : i;
    }
    return false;
  };
}

function unopenedClose({ masked, openAround, closeOf, strayCloseAfter }: MaskedText, start: number): number | undefined {
  const stray = strayCloseAfter(start);
  let open = stray === undefined ? undefined : openAround(start);
  while (open !== undefined && masked[open] !== '{') {
    open = openAround(open);
  }
  return open === undefined ? stray : closeOf(open);
}

function unopenedEndFinder(symbols: readonly RawSymbol[], { source, offset }: Region): (s: RawSymbol) => number | undefined {
  let starts: number[] | undefined;
  let inOrder: RawSymbol[] | undefined;
  const indentOf = (at: number) => {
    starts ??= lineStarts(source.masked);
    return source.indentAt(starts[lineOf(starts, at)]);
  };
  return (s) => {
    const close = unopenedClose(source, s.startOffset - offset);
    const indent = indentOf(s.startOffset - offset);
    if (close === undefined || indentOf(close) < indent) {
      return undefined;
    }
    inOrder ??= [...symbols].sort((a, b) => a.startOffset - b.startOffset);
    for (let i = firstFrom(inOrder, s.nameOffset + s.nameLength); i < inOrder.length && inOrder[i].startOffset < offset + close; i++) {
      if (indentOf(inOrder[i].startOffset - offset) <= indent) {
        return undefined;
      }
    }
    return offset + close + 1;
  };
}

function headerLineEnd({ masked, closeOf }: MaskedText, from: number): number {
  let i = from;
  while (i < masked.length && masked[i] !== '\n') {
    i = ('(['.includes(masked[i]) ? (closeOf(i) ?? i) : i) + 1;
  }
  return masked.slice(0, i).trimEnd().length;
}

function matchesOnce(subject: ShortenedText): (re: RegExp) => RegExpExecArray[] {
  const found = new Map<RegExp, RegExpExecArray[]>();
  return (re) => {
    const matches = found.get(re) ?? [...matchesOf(re, subject.text)];
    found.set(re, matches);
    return matches;
  };
}

interface Region {
  text: string;
  source: MaskedText;
  shortened: ShortenedText;
  offset: number;
  syntax: Syntax;
  sharedEnds: ReadonlySet<number>;
  branchesEnd: (from: number) => number | undefined;
}

function withoutCarriageReturn(text: string, end: number): number {
  return text[end - 1] === '\r' && (text[end] ?? '\n') === '\n' ? end - 1 : end;
}

function codeLineEnd(text: string, from: number): number {
  return withoutCarriageReturn(text, lineEndOffset(text, from));
}

function nameAt(text: string, masked: string, [from, to]: [number, number]): string {
  const name = text.slice(from, to);
  if (!name.includes('\n')) {
    return name;
  }
  if (/["'`]/.test(text[from - 1])) {
    return name.split('\n').map((line) => line.trim()).join(' ');
  }
  const codeLengths = masked.slice(from, to).split('\n').map((line) => line.trimEnd().length);
  return name.split('\n').map((line, i) => line.slice(0, codeLengths[i]).trim()).join('');
}

function sharedEndsIn(source: MaskedText): ReadonlySet<number> {
  const { masked, closeOf } = source;
  return new Set([...masked.matchAll(SHARED_BRACE_RE)].map(({ index }) => handlersEnd(source, (closeOf(index) ?? masked.length - 1) + 1)));
}

interface Branches {
  outer?: Branches;
  end?: number;
}

function branchesEndFinder(text: string): (from: number) => number | undefined {
  const directives: number[] = [];
  const around: (Branches | undefined)[] = [undefined];
  for (const { 1: directive, index } of text.matchAll(BRANCHING_RE)) {
    const innermost = around[around.length - 1];
    if (directive === 'endif' && innermost) {
      innermost.end = index;
    }
    directives.push(index);
    around.push(directive === 'endif' ? innermost?.outer : { outer: innermost });
  }
  return (from) => around[firstIndexFrom(directives, from)]?.end;
}

function opensSharedBrace(source: MaskedText, from: number, bodyEnd: number): boolean {
  const { masked, closeOf } = source;
  for (let i = from; i < bodyEnd; i++) {
    const isBrace = opensBrace(masked[i]);
    const close = isBrace || '(['.includes(masked[i]) ? (closeOf(i) ?? masked.length - 1) : i;
    if (isBrace && handlersEnd(source, close + 1) === bodyEnd) {
      return sharedDepth(masked[i]) !== undefined;
    }
    i = close;
  }
  return false;
}

function constructedClass({ masked }: MaskedText, start: number, nameStart: number): RawSymbol['constructs'] {
  if (ACCESS_RE.test(masked.slice(start, nameStart))) {
    return 'any class';
  }
  return ENDS_IN_HEADER_RE.test(masked.slice(Math.max(0, start - MAX_LOOK_AHEAD), start)) ? 'own class' : 'class around';
}

function* symbolsOfRule({ text, source, shortened, offset, syntax, sharedEnds, branchesEnd }: Region, c: Compiled, subject: ShortenedText, matches: readonly RegExpExecArray[]): Generator<RawSymbol> {
  const { rule } = c;
  const { masked } = source;
  const original = (range: [number, number] | undefined): [number, number] | undefined =>
    range && [subject.toOriginal(range[0]), subject.toOriginal(range[1])];
  for (const m of matches) {
    const start = subject.toOriginal(m.index + leadingWhitespace(m[0]));
    const end = subject.toOriginal(m.index + m[0].length);
    if (rule.matchRaw && masked[start] !== text[start]) {
      continue;
    }
    let nameIdx = original(m.indices?.groups?.name ?? m.indices?.groups?.otherName);
    let name = nameIdx && nameAt(text, masked, nameIdx);
    if (rule.nameTemplate) {
      name = renderNameTemplate(rule.nameTemplate, m.groups ?? {});
      nameIdx ??= [start, Math.min(lineEndOffset(text, start), start + 80, end)];
    }
    if (!nameIdx || !name) {
      continue;
    }
    const body = rule.locateBody ? rule.locateBody(source, { start, end, name }) : end;
    if (body === undefined) {
      continue;
    }
    const bodyEnd = typeof body === 'number' ? endOfBody(source, shortened, syntax, c, start, body) : body.end;
    name = rule.nameFrom?.(source, nameIdx[0], typeof body === 'number' ? body : end) ?? name;
    const target = original(m.indices?.groups?.target);
    const isShared = typeof body === 'number' && sharedEnds.has(bodyEnd);
    const sharedFrom = isShared ? branchesEnd(end) : undefined;
    yield {
      name,
      rule,
      startOffset: offset + start,
      endOffset: offset + withoutCarriageReturn(text, Math.max(bodyEnd, end)),
      nameOffset: offset + nameIdx[0],
      nameLength: Math.min(nameIdx[1], codeLineEnd(text, nameIdx[0])) - nameIdx[0],
      braceSearchedFrom: typeof body === 'number' ? offset + end : undefined,
      sharesBody: isShared && opensSharedBrace(source, body, bodyEnd),
      sharedFrom: sharedFrom === undefined ? undefined : offset + sharedFrom,
      constructs: rule.isConstructor ? constructedClass(source, start, nameIdx[0]) : undefined,
      target: target && text.slice(...target),
      level: rule.body === 'heading' ? headingLevel(m.groups ?? {}) : undefined,
      children: [],
    };
  }
}

function headingLevel(groups: Record<string, string | undefined>): number {
  if (groups.level) {
    return groups.level.length;
  }
  if (groups.under) {
    return groups.under.trim().startsWith('=') ? 1 : 2;
  }
  return 1;
}

function fixHeadingEnds(raw: RawSymbol[], text: string): void {
  const headings = raw.filter((s) => s.level !== undefined).sort((a, b) => a.startOffset - b.startOffset);
  const stack: RawSymbol[] = [];
  for (const h of headings) {
    if (stack.length && stack[stack.length - 1].level! >= h.level!) {
      let end = text.lastIndexOf('\n', h.startOffset - 1);
      if (text[end - 1] === '\r') {
        end--;
      }
      while (stack.length && stack[stack.length - 1].level! >= h.level!) {
        const prev = stack.pop()!;
        prev.endOffset = Math.max(prev.endOffset, end);
      }
    }
    stack.push(h);
  }
  for (const prev of stack) {
    prev.endOffset = Math.max(prev.endOffset, text.length);
  }
}

const MAX_DEPTH = 100;
const BYTE_ORDER_MARK = '\ufeff';

function repeatFinder(): (s: RawSymbol) => boolean {
  const firstNames = new Map<string, number>();
  return (s) => {
    const key = `${s.endOffset} ${s.name}`;
    const first = firstNames.get(key) ?? s.nameOffset;
    firstNames.set(key, first);
    return !!s.sharesBody && first !== s.nameOffset;
  };
}

function nest(raw: RawSymbol[]): RawSymbol[] {
  const sorted = [...raw].sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  const roots: RawSymbol[] = [];
  const stack: RawSymbol[] = [];
  const isRepeated = sorted.some((s) => s.sharesBody) ? repeatFinder() : () => false;
  for (const s of sorted) {
    if (isRepeated(s)) {
      continue;
    }
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (s.startOffset >= top.startOffset && s.endOffset <= top.endOffset && s !== top) {
        break;
      }
      stack.pop();
    }
    const top = stack[stack.length - 1];
    if (s.sharesBody && top?.endOffset === s.endOffset && top.nameOffset !== s.nameOffset) {
      while (stack[stack.length - 1]?.nameOffset === top.nameOffset) {
        stack.pop();
      }
    }
    (stack.length ? stack[stack.length - 1].children : roots).push(s);
    if (stack.length < MAX_DEPTH) {
      stack.push(s);
    }
  }
  return roots;
}

function belongsIn(around: readonly RawSymbol[], n: RawSymbol): boolean {
  const parent = around[around.length - 1] as RawSymbol | undefined;
  if (!n.rule.within) {
    return true;
  }
  if (!parent || !n.rule.within.includes(parent.rule.kind) || n.rule.notDirectlyIn?.includes(parent.rule.id)) {
    return false;
  }
  return !n.rule.isConstructor || n.constructs === 'any class' || constructs(parent, n) || (n.constructs === 'class around' && around.some((s) => s.rule.kind === 'class' && constructs(s, n)));
}

function constructs(type: RawSymbol | undefined, constructor: RawSymbol): boolean {
  return !!type && constructor.name.replace(/^~/, '').split('.')[0] === type.name.replace(/<[^]*>/g, '').split('::').pop();
}

function applyWithin(nodes: RawSymbol[], around: RawSymbol[] = []): RawSymbol[] {
  const out: RawSymbol[] = [];
  for (const n of nodes) {
    if (!belongsIn(around, n)) {
      out.push(...applyWithin(n.children, around));
    } else {
      around.push(n);
      n.children = applyWithin(n.children, around);
      around.pop();
      out.push(n);
    }
  }
  return out;
}

function applyHide(nodes: RawSymbol[], hidden: Set<string> | undefined): RawSymbol[] {
  const out: RawSymbol[] = [];
  for (const n of nodes) {
    if (hidden?.has(n.rule.id)) {
      out.push(...applyHide(n.children, hidden));
      continue;
    }
    const own = n.rule.hideChildren?.length ? new Set(n.rule.hideChildren) : undefined;
    n.children = applyHide(n.children, own);
    out.push(n);
  }
  return out;
}

function mergeClauses(nodes: RawSymbol[]): RawSymbol[] {
  const out: RawSymbol[] = [];
  for (const n of nodes) {
    n.children = mergeClauses(n.children);
    const prev = out[out.length - 1];
    if (prev && prev.rule.mergeClauses && n.rule.mergeClauses && prev.name === n.name && prev.rule.kind === n.rule.kind) {
      prev.endOffset = Math.max(prev.endOffset, n.endOffset);
      prev.children.push(...n.children);
      continue;
    }
    out.push(n);
  }
  return out;
}

function dedupe(nodes: RawSymbol[], seen: Set<number>): RawSymbol[] {
  const out: RawSymbol[] = [];
  for (const n of nodes) {
    if (seen.has(n.nameOffset)) {
      out.push(...dedupe(n.children, seen));
      continue;
    }
    seen.add(n.nameOffset);
    n.children = dedupe(n.children, seen);
    out.push(n);
  }
  return out;
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function lineOf(starts: number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

function finalize(nodes: RawSymbol[], starts: number[], parentPath: string): DetectedSymbol[] {
  return nodes.map((n) => {
    const path = parentPath ? `${parentPath}.${n.name}` : n.name;
    const nameLine = lineOf(starts, n.nameOffset);
    return {
      name: n.name,
      kind: n.rule.kind,
      ruleId: n.rule.id,
      startLine: lineOf(starts, n.startOffset),
      endLine: lineOf(starts, Math.max(n.startOffset, n.endOffset - 1)),
      nameLine,
      nameStartCol: n.nameOffset - starts[nameLine],
      nameEndCol: n.nameOffset - starts[nameLine] + n.nameLength,
      startOffset: n.startOffset,
      endOffset: n.endOffset,
      sharedFromLine: n.sharedFrom === undefined ? undefined : lineOf(starts, n.sharedFrom),
      target: n.target,
      path,
      children: finalize(n.children, starts, path),
    };
  });
}

export function detectSymbols(
  text: string,
  languageId: string,
  rules: DetectionRule[],
  options: DetectOptions = {},
): DetectionResult {
  const errors: RuleError[] = [];
  const syntax = syntaxForLanguage(languageId);
  const start = text[0] === BYTE_ORDER_MARK ? 1 : 0;
  const code = text.slice(start);
  const raw = collect(code, maskFor(code, syntax), start, languageId, syntax, rules, options, errors, 0);
  fixHeadingEnds(raw, text);
  const tree = mergeClauses(applyHide(dedupe(applyWithin(nest(raw)), new Set()), undefined));
  const uniqueErrors = errors.filter(
    (e, i) => errors.findIndex((x) => x.ruleId === e.ruleId && x.message === e.message) === i,
  );
  return { symbols: finalize(tree, lineStarts(text), ''), errors: uniqueErrors };
}

function symbolAt(symbols: readonly DetectedSymbol[], line: number): DetectedSymbol | undefined {
  const around = symbols.filter((s) => line >= s.startLine && line <= s.endLine);
  return around.find((s) => s.nameLine === line) ?? around[around.length - 1];
}

export function findInnermost(symbols: DetectedSymbol[], line: number): DetectedSymbol | undefined {
  const s = symbolAt(symbols, line);
  return s && (findInnermost(s.children, line) ?? s);
}

export function findEnclosing(symbols: DetectedSymbol[], line: number): DetectedSymbol[] {
  const s = symbolAt(symbols, line);
  if (!s) {
    return [];
  }
  const isShared = s.sharedFromLine !== undefined && line > s.sharedFromLine;
  const sharing = isShared ? symbols.filter((other) => other !== s && other.endOffset === s.endOffset && line >= other.startLine && line <= other.endLine) : [];
  const around = [...findEnclosing(s.children, line), s, ...sharing.flatMap((other) => [...findEnclosing(other.children, line), other])];
  return sharing.length ? around.sort((a, b) => a.endOffset - b.endOffset) : around;
}

export function findByPath(symbols: DetectedSymbol[], path: string, kind?: string): DetectedSymbol | undefined {
  let loose: DetectedSymbol | undefined;
  const walk = (list: DetectedSymbol[]): DetectedSymbol | undefined => {
    for (const s of list) {
      if (s.path === path) {
        if (!kind || s.kind === kind) {
          return s;
        }
        loose = loose ?? s;
      }
      const hit = walk(s.children);
      if (hit) {
        return hit;
      }
    }
    return undefined;
  };
  return walk(symbols) ?? loose;
}

function asWritten(builtin: DetectionRule, own: DetectionRule): DetectionRule {
  if (own.pattern === undefined && own.end === undefined) {
    return builtin;
  }
  const letters = builtin.allLetters ? withAllLetters : (source: string) => source;
  const kept = { ...builtin, pattern: letters(builtin.pattern), end: builtin.end && letters(builtin.end), allLetters: false };
  return own.pattern === undefined ? kept : { ...kept, isConstructor: false, locateBody: undefined, nameFrom: undefined };
}

export function mergeRules(
  builtin: DetectionRule[],
  user: DetectionRule[],
  disabled: string[],
): DetectionRule[] {
  const byId = new Map<string, DetectionRule>();
  for (const r of builtin) {
    byId.set(r.id, r);
  }
  for (const r of user) {
    const base = byId.get(r.id);
    byId.set(r.id, base ? { ...asWritten(base, r), ...r } : r);
  }
  const off = new Set(disabled);
  return [...byId.values()].map((r) => (off.has(r.id) ? { ...r, enabled: false } : r));
}
