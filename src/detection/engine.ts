import { findBlockEnd } from './blockEnd';
import { lineEndOffset } from './lines';
import { ShortenedText, shortenLongGaps } from './longGaps';
import { maskText, syntaxForLanguage } from './mask';
import { MaskedText, maskForRanges, withMaskedText } from './maskedText';
import { allLetters, withAllLetters } from './names';
import { DetectedSymbol, DetectionResult, DetectionRule, RuleError, Syntax } from './types';

const MAX_HEADER_SCAN = 4000;
const WHERE_RE = allLetters(/^where\b/);
const INLINE_END_RE = allLetters(/(?:^|[;\s])end\b/);
const END_LINE_RE = allLetters(/^\s*end\b/);
const ENDS_WITH_OPERATOR_RE = /(?:&&|\|\||\?\?|[^+]\+|[^-]-|[*%^&|:=.]|\s\?)$/;
const STARTS_WITH_OPERATOR_RE = /\s*(?:\?\.|\.(?!\.)|->|&&|\|\||\?[?:]|(?:[-+*/%?:<>]|[=!<>]==?)(?=\s))/y;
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

const compiledRules = new WeakMap<DetectionRule, CompiledRule>();

function compileRule(rule: DetectionRule): CompiledRule {
  const flags = buildFlags(rule);
  const letters = rule.allLetters ? withAllLetters : (source: string) => source;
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

function compileRules(rules: DetectionRule[], errors: RuleError[]): Compiled[] {
  const out: Compiled[] = [];
  for (const rule of rules) {
    let compiled = compiledRules.get(rule);
    if (!compiled) {
      compiled = compileRule(rule);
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

function execAt(re: RegExp, text: string, at: number): RegExpExecArray | null {
  re.lastIndex = at;
  return re.exec(text);
}

function* matchesOf(re: RegExp, text: string): Generator<RegExpExecArray> {
  let at = 0;
  for (let m = execAt(re, text, at); m; m = execAt(re, text, at)) {
    at = m.index + Math.max(1, m[0].length);
    yield m;
  }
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

const TYPE_DEFINED_RE = /[ \t]*=(?![=>])/y;
const TYPE_BEFORE_BRACE_RE = /(?:[:|&<,?]|=>|\b(?:is|extends))\s*$/;
const ARROW_IN_TYPES: readonly Syntax[] = ['c', 'jsx'];
const GO_TYPE_BEFORE_BRACE_RE = /\b(?:interface|struct)\s*$/;
const AFTER_INITIALIZER_RE = /\s*[,{]/y;
const AFTER_DART_INITIALIZER_RE = /\s*[,{;]/y;
const AFTER_CONST_ARGUMENT_RE = /\s*[,>]/y;

function matchesAt(re: RegExp, text: string, at: number): boolean {
  re.lastIndex = at;
  return re.test(text);
}

function headerBraces({ masked, closeOf }: MaskedText, syntax: Syntax, from: number): (open: number) => boolean {
  const before = (open: number) => masked.slice(Math.max(from, open - 200), open);
  const followedBy = (re: RegExp) => (open: number) => matchesAt(re, masked, (closeOf(open) ?? masked.length) + 1);
  const afterColon = (open: number) => /(?<!:):(?!:)/.test(masked.slice(from, open));
  switch (syntax) {
    case 'c':
    case 'jsx':
      return (open) => TYPE_BEFORE_BRACE_RE.test(before(open));
    case 'go':
      return (open) => GO_TYPE_BEFORE_BRACE_RE.test(before(open));
    case 'rust':
      return followedBy(AFTER_CONST_ARGUMENT_RE);
    case 'cpp':
      return (open) => afterColon(open) && followedBy(AFTER_INITIALIZER_RE)(open);
    case 'dart':
      return (open) => afterColon(open) && followedBy(AFTER_DART_INITIALIZER_RE)(open);
    default:
      return () => false;
  }
}

function findBraceEnd(source: MaskedText, syntax: Syntax, matchEnd: number, optionalBody = false): number {
  const { masked, closeOf, isInString } = source;
  const from = masked[matchEnd - 1] === '(' ? (closeOf(matchEnd - 1) ?? matchEnd - 1) + 1 : matchEnd;
  const startsInBody = masked.slice(Math.max(0, from - 2), from) === '=>';
  const isInHeader = startsInBody ? () => false : headerBraces(source, syntax, from);
  let afterArrow = startsInBody;
  let exprStarted = false;
  let limit = from + MAX_HEADER_SCAN;
  for (let i = from; i < limit && i < masked.length; i++) {
    const c = masked[i];
    if (c === ' ') {
      limit++;
      continue;
    }
    if (c === '(' || c === '[' || (c === '{' && (exprStarted || isInHeader(i)))) {
      const close = closeOf(i);
      if (close === undefined) {
        break;
      }
      exprStarted ||= afterArrow;
      limit += close - i;
      i = close;
      continue;
    }
    if (c === '{') {
      return braceEnd(source, i);
    }
    if (c === ';') {
      return i + 1;
    }
    if (c === '}') {
      return i;
    }
    if (c === '=' && masked[i + 1] === '>') {
      afterArrow = startsInBody || !ARROW_IN_TYPES.includes(syntax);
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
      if (exprStarted && !expressionContinues(masked, i)) {
        return i;
      }
      if (optionalBody && !afterArrow) {
        const rest = masked.slice(i + 1, i + 200).trimStart();
        if (!rest.startsWith('{') && !rest.startsWith(':') && !WHERE_RE.test(rest)) {
          return i;
        }
      }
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
    hasGo: /^[ \t]*GO[ \t]*;?[ \t]*\r?$/im.test(masked),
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
      withAllLetters(String.raw`\b(BEGIN|CASE|END)\b(?:[ \t]+(IF|LOOP|WHILE|REPEAT|FOR|CASE)\b)?|^([ \t]*GO[ \t]*;?[ \t]*)\r?$|^([ \t]*\/[ \t]*)\r?$`) +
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

function findEndKeywordEnd(source: MaskedText, matchStart: number, from: number): number {
  const { masked } = source;
  const headerEnd = lineEndOffset(masked, from);
  const rest = masked.slice(from, headerEnd);
  if (INLINE_END_RE.test(rest) || /^(?:\([^)]*\))?[ \t]*=[^=~>]/.test(rest)) {
    return headerEnd;
  }
  const { end, next } = blockLinesEnd(source, headerEnd, matchStart, deeperThan(source, matchStart));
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
  for (let i = from; i < limit && i < masked.length; i++) {
    const c = masked[i];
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
      return findBraceEnd(source, syntax, matchEnd, c.rule.optionalBody === true);
    case 'indent':
      return findIndentEnd(source, matchStart, matchEnd);
    case 'pair':
      return shortened.toOriginal(findPairEnd(shortened.text, c, shortened.fromOriginal(matchEnd)));
    case 'end':
      return findEndKeywordEnd(source, matchStart, matchEnd);
    case 'statement':
      return findStatementEnd(masked, matchStart, matchEnd, statementContextOf(source));
    case 'indentBlock':
      return findIndentBlockEnd(source, matchStart, matchEnd, syntax === 'makefile');
    case 'braceOrIndent':
      return findBraceOrIndentEnd(source, matchStart, matchEnd);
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
  const compiled = compileRules(rules, errors);
  const out: RawSymbol[] = [];

  for (const c of compiled.filter((x) => x.rule.body === 'embedded')) {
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
  let shortenedRaw: ShortenedText | undefined;
  for (const c of compiled.filter((x) => x.rule.body !== 'embedded')) {
    const subject = c.rule.matchRaw ? (shortenedRaw ??= shortenLongGaps(text)) : shortened;
    const original = (range: [number, number] | undefined): [number, number] | undefined =>
      range && [subject.toOriginal(range[0]), subject.toOriginal(range[1])];
    for (const m of matchesOf(c.start, subject.text)) {
      const matchStart = subject.toOriginal(m.index! + leadingWhitespace(m[0]));
      const matchEnd = subject.toOriginal(m.index! + m[0].length);
      if (c.rule.matchRaw && masked[matchStart] !== text[matchStart]) {
        continue;
      }
      let nameIdx = original(m.indices?.groups?.name);
      let name = m.groups?.name;
      if (c.rule.nameTemplate) {
        name = renderNameTemplate(c.rule.nameTemplate, m.groups ?? {});
        nameIdx ??= [matchStart, Math.min(lineEndOffset(text, matchStart), matchStart + 80, matchEnd)];
      }
      if (!nameIdx || !name || c.rule.accepts?.(source, { start: matchStart, end: matchEnd, name }) === false) {
        continue;
      }
      const endOffset = endOfBody(source, shortened, syntax, c, matchStart, matchEnd);
      const targetIdx = original(m.indices?.groups?.target);
      out.push({
        name,
        rule: c.rule,
        startOffset: offset + matchStart,
        endOffset: offset + Math.max(endOffset, matchEnd),
        nameOffset: offset + nameIdx[0],
        nameLength: nameIdx[1] - nameIdx[0],
        target: targetIdx ? text.slice(targetIdx[0], targetIdx[1]) : undefined,
        level: c.rule.body === 'heading' ? headingLevel(m.groups ?? {}) : undefined,
        children: [],
      });
    }
  }
  return out;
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

function nest(raw: RawSymbol[]): RawSymbol[] {
  const sorted = [...raw].sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  const roots: RawSymbol[] = [];
  const stack: RawSymbol[] = [];
  for (const s of sorted) {
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (s.startOffset >= top.startOffset && s.endOffset <= top.endOffset && s !== top) {
        break;
      }
      stack.pop();
    }
    (stack.length ? stack[stack.length - 1].children : roots).push(s);
    stack.push(s);
  }
  return roots;
}

function belongsIn(parent: RawSymbol | undefined, n: RawSymbol): boolean {
  if (!n.rule.within) {
    return true;
  }
  if (!parent || !n.rule.within.includes(parent.rule.kind)) {
    return false;
  }
  return !n.rule.isConstructor || n.name.split('.')[0] === parent.name;
}

function applyWithin(nodes: RawSymbol[], parent?: RawSymbol): RawSymbol[] {
  const out: RawSymbol[] = [];
  for (const n of nodes) {
    if (!belongsIn(parent, n)) {
      out.push(...applyWithin(n.children, parent));
    } else {
      n.children = applyWithin(n.children, n);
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
  const source = maskFor(text, syntax);
  const raw = collect(text, source, 0, languageId, syntax, rules, options, errors, 0);
  fixHeadingEnds(raw, text);
  const tree = mergeClauses(applyHide(dedupe(applyWithin(nest(raw)), new Set()), undefined));
  const uniqueErrors = errors.filter(
    (e, i) => errors.findIndex((x) => x.ruleId === e.ruleId && x.message === e.message) === i,
  );
  return { symbols: finalize(tree, lineStarts(text), ''), errors: uniqueErrors };
}

export function findInnermost(symbols: DetectedSymbol[], line: number): DetectedSymbol | undefined {
  for (const s of symbols) {
    if (line >= s.startLine && line <= s.endLine) {
      return findInnermost(s.children, line) ?? s;
    }
  }
  return undefined;
}

export function findEnclosing(symbols: DetectedSymbol[], line: number): DetectedSymbol[] {
  for (const s of symbols) {
    if (line >= s.startLine && line <= s.endLine) {
      return [...findEnclosing(s.children, line), s];
    }
  }
  return [];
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
  return own.pattern === undefined ? kept : { ...kept, isConstructor: false, accepts: undefined };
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
