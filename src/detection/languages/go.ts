import { endAt, matchesAt } from '../bodyBrace';
import { MaskedText } from '../maskedText';
import { allLetters } from '../names';
import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const IN_TYPE_GROUP_RE = /(?:^|\n)[ \t]*type[ \t]*$/;
const IN_VALUE_GROUP_RE = /(?:^|\n)[ \t]*(?:var|const)[ \t]*$/;
const LINE_END_RE = /[ \t]*(?:\r?\n|$)/y;

const TYPE_KEYWORD_RE = allLetters(/\s+(?:struct|interface)\b\s*(?=\{)/y);
const SPACE_RE = /[ \t]*/y;

function namedType(source: MaskedText, { start, end: nameEnd }: { start: number; end: number }): number | undefined {
  const { masked, openAround, closeOf } = source;
  const afterName = endAt(SPACE_RE, masked, nameEnd)!;
  const typeFrom = masked[afterName] === '[' ? (closeOf(afterName) ?? masked.length) + 1 : nameEnd;
  const end = endAt(TYPE_KEYWORD_RE, masked, typeFrom);
  if (end === undefined) {
    return undefined;
  }
  if (/^type\s/.test(masked.slice(start, start + 5))) {
    return end;
  }
  const open = openAround(start);
  if (open === undefined) {
    return end;
  }
  const before = masked.slice(Math.max(0, open - 200), open);
  if (masked[open] !== '(' || IN_VALUE_GROUP_RE.test(before)) {
    return undefined;
  }
  const close = closeOf(end);
  const isAlone = close !== undefined && matchesAt(LINE_END_RE, masked, close + 1);
  return IN_TYPE_GROUP_RE.test(before) || isAlone ? end : undefined;
}

const rules: DetectionRule[] = [
  {
    id: 'go-method',
    label: 'func (s *Server) Xxx() {}',
    languages: ['go'],
    pattern: String.raw`^func\s*\(\s*(?:[A-Za-z_]\w*[ \t]+)?[\s*(]*(?<recv>[A-Za-z_]\w*)(?:\[(?:[^[\]]|\[[^[\]]*\])*\])?[\s),]*\)\s*(?<name>[A-Za-z_]\w*)(?=\s*\()`,
    nameTemplate: '${recv}.${name}',
    kind: 'method',
    body: 'brace',
  },
  {
    id: 'go-func',
    label: 'func Xxx() {}',
    languages: ['go'],
    pattern: String.raw`^func(?:[ \t]+|\s+(?=[A-Za-z_]\w*[ \t]*[(\[]))(?<name>[A-Za-z_]\w*)`,
    kind: 'function',
    body: 'brace',
  },
  {
    id: 'go-type',
    label: 'type Xxx struct／interface {}',
    languages: ['go'],
    pattern: String.raw`^[ \t]*(?:type[ \t]+)?(?<name>[A-Za-z_]\w*)(?=[ \t]*\[|[ \t]+(?:struct|interface)\b)`,
    kind: 'class',
    body: 'brace',
    locateBody: namedType,
  },
];

export const go: LanguageDef = {
  syntax: { go: 'go' },
  extensions: { '.go': 'go' },
  projectExtensions: ['go'],
  rules,
};
