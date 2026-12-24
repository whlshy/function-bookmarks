import { JULIA_NAME_CHAR, JULIA_NAME_START } from './juliaNames';
import { lineEndOffset } from './lines';
import { MaskedText } from './maskedText';
import { allLetters, isNameChar, isNameStart, withAllLetters } from './names';
import { Syntax } from './types';

function lastNonEmptyBefore(text: string, limit: number, fallback: number): number {
  let i = Math.min(limit, text.length) - 1;
  while (i >= fallback && (text[i] === ' ' || text[i] === '\t' || text[i] === '\r' || text[i] === '\n')) {
    i--;
  }
  return i >= fallback ? i + 1 : fallback;
}

function lastMatlabCodeBefore(masked: string, limit: number, fallback: number): number {
  let end = lastNonEmptyBefore(masked, limit, fallback);
  while (end > fallback) {
    const lineStart = masked.lastIndexOf('\n', end - 1) + 1;
    if (masked.slice(lineStart, end).trim() !== '%%') {
      break;
    }
    end = lastNonEmptyBefore(masked, lineStart, fallback);
  }
  return end;
}

const MATLAB_BLOCK_HEADER_RE = /[ \t]*(?:\([^)]*\)[ \t]*)?(?:;|\r?\n|$)/y;

function opensMatlabBlock(masked: string, from: number): boolean {
  MATLAB_BLOCK_HEADER_RE.lastIndex = from;
  return MATLAB_BLOCK_HEADER_RE.test(masked);
}

const MATLAB_OPENERS = new Set(['function', 'classdef', 'if', 'for', 'parfor', 'while', 'switch', 'try', 'spmd']);
const MATLAB_CLASS_BLOCKS = new Set(['properties', 'methods', 'events', 'enumeration']);

const MATLAB_NEXT_FUNCTION_RE = allLetters(/^[ \t]*function\b/gm);
const MATLAB_FIRST_FUNCTION_RE = allLetters(/^[ \t]*function\b/m);
const MATLAB_CLASSDEF_RE = allLetters(/^classdef\b/);
const MATLAB_FUNCTION_RE = allLetters(/^function\b/);
const endlessMatlab = new WeakMap<MaskedText, boolean>();

function functionsWithoutEnd(source: MaskedText): boolean {
  const { masked } = source;
  let isEndless = endlessMatlab.get(source);
  if (isEndless === undefined) {
    const first = MATLAB_FIRST_FUNCTION_RE.exec(masked);
    isEndless = !!first && scanMatlab(masked, first.index + first[0].length, false, true).end === undefined;
    endlessMatlab.set(source, isEndless);
  }
  return isEndless;
}

function findMatlabEnd(source: MaskedText, matchStart: number, from: number): number {
  const { masked } = source;
  const header = masked.slice(matchStart, from).trimStart();
  const isClassdef = MATLAB_CLASSDEF_RE.test(header);
  const isFunction = MATLAB_FUNCTION_RE.test(header);
  const headerEnd = lineEndOffset(masked, from);
  if (isFunction && functionsWithoutEnd(source)) {
    MATLAB_NEXT_FUNCTION_RE.lastIndex = headerEnd;
    return lastMatlabCodeBefore(masked, MATLAB_NEXT_FUNCTION_RE.exec(masked)?.index ?? masked.length, headerEnd);
  }
  const { end, firstNextFn } = scanMatlab(masked, from, isClassdef, isFunction);
  if (end !== undefined) {
    return end;
  }
  const limit = isFunction && firstNextFn !== undefined ? masked.lastIndexOf('\n', firstNextFn) + 1 : masked.length;
  return lastMatlabCodeBefore(masked, limit, headerEnd);
}

function scanMatlab(
  masked: string,
  from: number,
  isClassdef: boolean,
  isFunction: boolean,
): { end?: number; firstNextFn?: number } {
  const stack: string[] = [isClassdef ? 'classdef' : isFunction ? 'function' : 'block'];
  let firstNextFn: number | undefined;
  let bracketDepth = 0;
  let stmtStart = false;
  const n = masked.length;
  let i = from;

  while (i < n) {
    const ch = masked[i];
    if (ch === '\n' || ch === ';') {
      if (bracketDepth === 0) {
        stmtStart = true;
      }
      i++;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      bracketDepth++;
      stmtStart = false;
      i++;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      stmtStart = false;
      i++;
      continue;
    }
    if (isNameStart(ch)) {
      const start = i;
      while (i < n && isNameChar(masked[i])) {
        i++;
      }
      const prev = start > 0 ? masked[start - 1] : '';
      const word = masked.slice(start, i);
      const wasStmtStart = stmtStart;
      stmtStart = false;
      if (bracketDepth > 0 || prev === '.') {
        continue;
      }
      if (word === 'end') {
        stack.pop();
        if (stack.length === 0) {
          return { end: i };
        }
        continue;
      }
      if (MATLAB_OPENERS.has(word)) {
        if (isFunction && (word === 'function' || word === 'classdef') && stack.length === 1 && firstNextFn === undefined) {
          firstNextFn = start;
        }
        stack.push(word === 'classdef' ? 'classdef' : word === 'function' ? 'function' : 'block');
        continue;
      }
      const top = stack[stack.length - 1];
      if (
        wasStmtStart &&
        ((top === 'classdef' && MATLAB_CLASS_BLOCKS.has(word)) || (top === 'function' && word === 'arguments')) &&
        opensMatlabBlock(masked, i)
      ) {
        stack.push('block');
      }
      continue;
    }
    stmtStart = false;
    i++;
  }

  return { firstNextFn };
}

const MAX_EXPRESSION_SCAN = 4000;
const JULIA_CONTINUES_RE = /[-+*/?:&|,=<>^%\\]$/;

const JULIA_NAME_START_RE = new RegExp(`[${JULIA_NAME_START}]`);
const JULIA_NAME_CHAR_RE = new RegExp(`[${JULIA_NAME_CHAR}]`);
const JULIA_TYPE_RE = allLetters(/^[ \t]+type\b/);
const JULIA_OPENERS = new Set([
  'function',
  'macro',
  'struct',
  'module',
  'baremodule',
  'if',
  'for',
  'while',
  'try',
  'let',
  'begin',
  'quote',
  'do',
]);

function findJuliaEnd({ masked, closeOf, isInString }: MaskedText, from: number, optionalBody: boolean): number {
  let depth = optionalBody ? 0 : 1;
  let started = false;
  let i = from;
  let limit = from + MAX_EXPRESSION_SCAN;
  const n = masked.length;

  while (i < n && (depth > 0 || i <= limit)) {
    const ch = masked[i];
    if (ch === ' ') {
      limit++;
      i++;
      continue;
    }
    if (ch === '\n' && depth === 0 && started && !isInString(i) && !JULIA_CONTINUES_RE.test(masked.slice(Math.max(from, i - MAX_EXPRESSION_SCAN), i).trimEnd())) {
      return i;
    }
    if (ch !== '\t' && ch !== '\r' && ch !== '\n') {
      started = true;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      const close = closeOf(i);
      if (close === undefined && depth === 0) {
        break;
      }
      const after = (close ?? i) + 1;
      limit += after - i;
      i = after;
      continue;
    }
    if (!JULIA_NAME_START_RE.test(ch)) {
      i++;
      continue;
    }
    const start = i;
    while (i < n && JULIA_NAME_CHAR_RE.test(masked[i])) {
      i++;
    }
    const word = masked.slice(start, i);
    if (start > 0 && '.:'.includes(masked[start - 1])) {
      continue;
    }
    if (word === 'end') {
      depth--;
      if (depth <= 0) {
        return i;
      }
    } else if (JULIA_OPENERS.has(word)) {
      depth++;
    } else if (word === 'abstract' || word === 'primitive') {
      const type = JULIA_TYPE_RE.exec(masked.slice(i, i + 20));
      if (type) {
        depth++;
        i += type[0].length;
      }
    }
  }
  return i >= n && depth === 0 && started ? n : lineEndOffset(masked, from);
}

const FORTRAN_SPEC = String.raw`(?:\([^()\r\n]*\)|\*(?:\([^()\r\n]*\)|\d+))?`;
const FORTRAN_TYPE = String.raw`(?:(?:double[ \t]+(?:precision|complex)|integer|real|logical|complex|character|byte)${FORTRAN_SPEC}|(?:type|class)[ \t]*\([^()\r\n]*\))`;
const FORTRAN_FN_PREFIX = String.raw`(?:(?:pure|impure|elemental|recursive|non_recursive|module|${FORTRAN_TYPE})[ \t]+){0,6}`;
const FORTRAN_SUB_PREFIX = String.raw`(?:(?:pure|impure|elemental|recursive|non_recursive|module)[ \t]+){0,4}`;

const FORTRAN_OPEN_RE = new RegExp(
  withAllLetters(
    String.raw`^[ \t]*(?:` +
      String.raw`(?<program>program)[ \t]+[A-Za-z_]\w*\b|` +
      String.raw`(?<module>module)[ \t]+(?!procedure\b|subroutine\b|function\b|pure\b|impure\b|elemental\b|recursive\b|non_recursive\b|real\b|integer\b|logical\b|character\b|complex\b|double\b|byte\b|type\b|class\b)[A-Za-z_]\w*\b|` +
      String.raw`(?<submodule>submodule)[ \t]*\([^)\r\n]+\)[ \t]*[A-Za-z_]\w*\b|` +
      String.raw`${FORTRAN_SUB_PREFIX}(?<subroutine>subroutine)[ \t]+[A-Za-z_]\w*\b|` +
      String.raw`${FORTRAN_FN_PREFIX}(?<function>function)[ \t]+[A-Za-z_]\w*\b|` +
      String.raw`(?<type>type)(?:(?:[ \t]*,[^:\r\n]*|[ \t]*)::[ \t]*|[ \t]+(?!is[ \t]*\())[A-Za-z_]\w*\b|` +
      String.raw`(?:abstract[ \t]+)?(?<interface>interface)(?:[ \t]+(?:(?:operator|assignment|read|write)[ \t]*\([^)\r\n]+\)|[A-Za-z_]\w*))?[ \t]*\r?$` +
      String.raw`)`,
  ),
  'i',
);

const FORTRAN_END_TYPED_RE = allLetters(/^[ \t]*(?:\d+[ \t]+)?end[ \t]*(program|module|submodule|subroutine|function|type|interface)\b/i);
const FORTRAN_END_BARE_RE = /^[ \t]*(?:\d+[ \t]+)?end[ \t]*\r?$/i;
const FORTRAN_BARE_ENDABLE = new Set(['program', 'module', 'submodule', 'subroutine', 'function']);

function fortranHeaderKind(header: string): string {
  const m = FORTRAN_OPEN_RE.exec(header.trim());
  if (m?.groups) {
    for (const k of ['program', 'module', 'submodule', 'subroutine', 'function', 'type', 'interface']) {
      if (m.groups[k]) {
        return k;
      }
    }
  }
  return 'subroutine';
}

function findFortranEnd(masked: string, matchStart: number, from: number): number {
  const lineStart = masked.lastIndexOf('\n', matchStart) + 1;
  const headerLineEnd = lineEndOffset(masked, matchStart);
  const kind = fortranHeaderKind(masked.slice(lineStart, headerLineEnd));
  const stack: string[] = [kind];

  const handleStmt = (stmt: string, stmtEnd: number): number | undefined => {
    const trimmed = stmt.trim();
    if (!trimmed) {
      return undefined;
    }
    const typedEnd = FORTRAN_END_TYPED_RE.exec(trimmed);
    if (typedEnd) {
      const endKind = typedEnd[1].toLowerCase();
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k] === endKind) {
          stack.length = k;
          break;
        }
      }
      if (stack.length === 0) {
        return stmtEnd;
      }
      return undefined;
    }
    if (FORTRAN_END_BARE_RE.test(trimmed)) {
      if (stack.length > 0 && FORTRAN_BARE_ENDABLE.has(stack[stack.length - 1])) {
        stack.pop();
        if (stack.length === 0) {
          return stmtEnd;
        }
      }
      return undefined;
    }
    const opened = FORTRAN_OPEN_RE.exec(trimmed);
    if (opened?.groups) {
      for (const k of ['program', 'module', 'submodule', 'subroutine', 'function', 'type', 'interface']) {
        if (opened.groups[k]) {
          stack.push(k);
          break;
        }
      }
    }
    return undefined;
  };

  const sameLineRest = masked.slice(from, headerLineEnd);
  if (sameLineRest.includes(';')) {
    let offset = from;
    for (const part of sameLineRest.split(';').slice(1)) {
      offset = masked.indexOf(';', offset) + 1;
      const done = handleStmt(part, offset + part.length);
      if (done !== undefined) {
        return done;
      }
    }
  }

  let pos = headerLineEnd + 1;
  const n = masked.length;
  while (pos < n) {
    const le = lineEndOffset(masked, pos);
    const line = masked.slice(pos, le);
    if (line.includes(';')) {
      let cur = pos;
      for (const part of line.split(';')) {
        const done = handleStmt(part, cur + part.length);
        if (done !== undefined) {
          return done;
        }
        cur += part.length + 1;
      }
    } else {
      const done = handleStmt(line, le);
      if (done !== undefined) {
        return done;
      }
    }
    pos = le + 1;
  }
  return headerLineEnd;
}

const VB_CONTAINERS = new Set(['namespace', 'class', 'module', 'structure', 'interface', 'enum']);
const VB_MEMBERS = new Set(['sub', 'function', 'property']);
const VB_HEADER_KIND_RE = allLetters(/\b(namespace|class|module|structure|interface|enum|sub|function|property)\b/i);
const VB_MOD_PREFIX = String.raw`(?:(?:<[^>\r\n]+>|[Pp]ublic|[Pp]rivate|[Pp]rotected|[Ff]riend|[Ss]tatic|[Ss]hared|[Oo]verridable|[Nn]otOverridable|[Oo]verrides|[Oo]verloads|[Ss]hadows|[Mm]ustOverride|[Mm]ustInherit|[Nn]otInheritable|[Pp]artial|[Rr]eadOnly|[Ww]riteOnly|[Dd]efault|[Aa]sync|[Ii]terator|[Ww]idening|[Nn]arrowing|[Gg]lobal)[ \t]+)*`;
const VB_END_RE = allLetters(/^[ \t]*end[ \t]+(namespace|class|module|structure|interface|enum|sub|function|property)\b/i);
const VB_PROP_ACCESSOR_RE = allLetters(/^[ \t]*(?:<[^>\r\n]+>[ \t]+)*(?:(?:public|private|protected|friend)[ \t]+)*(?:get|set)\b/i);
const VB_MUST_OVERRIDE_RE = allLetters(/\bmustoverride\b/i);
const VB6_ACCESSOR_RE = allLetters(/\bproperty[ \t]+(?:get|let|set)\b/i);
const VB_NO_BODY_RE = allLetters(/\b(?:declare|delegate|mustoverride|exit)\b/i);
const VB_LAMBDA_FN_RE = /(?:^|[=,(:\s])(?:(?:async|iterator)[ \t]+)?function[ \t]*\((?:[^()\r\n]|\([^()\r\n]*\))*\)(?:[ \t]+as[ \t]+[^\r\n]+?)?[ \t]*\r?$/i;
const VB_LAMBDA_SUB_RE = /(?:^|[=,(:\s])(?:async[ \t]+)?sub[ \t]*\((?:[^()\r\n]|\([^()\r\n]*\))*\)[ \t]*\r?$/i;

function vbLogicalLineEnd(masked: string, start: number): number {
  let le = lineEndOffset(masked, start);
  while (le < masked.length) {
    const line = masked.slice(start, le).trimEnd();
    if (!/(?:^|[ \t])_$/.test(line)) {
      break;
    }
    start = le + 1;
    le = lineEndOffset(masked, start);
  }
  return le;
}

function vbNextNonEmptyLine(masked: string, pos: number): string | undefined {
  const n = masked.length;
  while (pos < n) {
    const le = lineEndOffset(masked, pos);
    const line = masked.slice(pos, le);
    if (line.trim() !== '') {
      return line;
    }
    pos = le + 1;
  }
  return undefined;
}

function findVbEnd(masked: string, matchStart: number, from: number): number {
  const headerSlice = masked.slice(matchStart, from);
  const kindMatch = VB_HEADER_KIND_RE.exec(headerSlice);
  const kind = kindMatch ? kindMatch[1].toLowerCase() : 'sub';
  const headerEnd = vbLogicalLineEnd(masked, matchStart);

  if (VB_MUST_OVERRIDE_RE.test(headerSlice)) {
    return headerEnd;
  }
  if (kind === 'property') {
    const hasVb6Accessor = VB6_ACCESSOR_RE.test(headerSlice);
    if (!hasVb6Accessor) {
      const nextLine = vbNextNonEmptyLine(masked, headerEnd + 1);
      if (!nextLine || !VB_PROP_ACCESSOR_RE.test(nextLine)) {
        return headerEnd;
      }
    }
  }

  const openRe = new RegExp(withAllLetters(`^[ \\t]*${VB_MOD_PREFIX}${kind}\\b`), 'i');
  const isMember = VB_MEMBERS.has(kind);
  let depth = 1;
  let pos = headerEnd + 1;
  const n = masked.length;

  while (pos < n) {
    const le = vbLogicalLineEnd(masked, pos);
    const raw = masked.slice(pos, le);
    const trimmed = raw.trim();
    if (trimmed) {
      const endMatch = VB_END_RE.exec(trimmed);
      if (endMatch) {
        const endKind = endMatch[1].toLowerCase();
        if (endKind === kind) {
          depth--;
          if (depth === 0) {
            return le;
          }
        } else if (isMember && VB_CONTAINERS.has(endKind)) {
          return headerEnd;
        }
      } else if (kind === 'function' && VB_LAMBDA_FN_RE.test(trimmed)) {
        depth++;
      } else if (kind === 'sub' && VB_LAMBDA_SUB_RE.test(trimmed)) {
        depth++;
      } else if (openRe.test(trimmed) && !VB_NO_BODY_RE.test(trimmed)) {
        if (kind === 'property') {
          const hasVb6 = VB6_ACCESSOR_RE.test(trimmed);
          const next = vbNextNonEmptyLine(masked, le + 1);
          if (hasVb6 || (next && VB_PROP_ACCESSOR_RE.test(next))) {
            depth++;
          }
        } else {
          depth++;
        }
      }
    }
    pos = le + 1;
  }
  return headerEnd;
}

export function findBlockEnd(
  source: MaskedText,
  syntax: Syntax,
  matchStart: number,
  from: number,
  optionalBody = false,
): number {
  const { masked } = source;
  switch (syntax) {
    case 'matlab':
      return findMatlabEnd(source, matchStart, from);
    case 'julia':
      return findJuliaEnd(source, from, optionalBody);
    case 'fortranFree':
    case 'fortranFixed':
      return findFortranEnd(masked, matchStart, from);
    case 'vb':
      return findVbEnd(masked, matchStart, from);
    default:
      return findJuliaEnd(source, from, optionalBody);
  }
}
