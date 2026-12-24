import { elixirBody, elixirFunctionBody, elixirTestBody } from '../elixirEnd';
import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const DEEPEST_PARENTHESES = 6;
const IN_PARENTHESES = Array.from({ length: DEEPEST_PARENTHESES }).reduce<string>((inner) => String.raw`\((?:[^()]|${inner}){0,400}\)`, String.raw`\([^()]{0,400}\)`);
const EX_MODULE = String.raw`(?:[A-Z]\w*|__MODULE__(?!\w))(?:\s*\.\s*\w+[?!]?(?:${IN_PARENTHESES})?){0,40}`;
const EX_DEF = String.raw`(?:defmacrop?|defguardp?|defdelegate|defnp?|defp?)`;
const OPENS = String.raw`(?:[ \t]+|[ \t]*\(\s*)`;
const WORD_ENDS = String.raw`(?![\w?!])`;

const SYMBOLS = String.raw`\+\+\+?|---?|\.\.(?!\.)|<<<|<<~|<~>?|<>|<=|<-|<(?!<|%[-=#%\s])|>>>|>=|>(?!>)|~>>?|&&&?|\|(?:\|\|?|>)?|===?|=~|=(?!>)|!==?|\*\*?|//?|\^\^\^|::`;
const PLUS_OR_MINUS = String.raw`(?:(?<![ \t])[-+]|[-+](?=[ \t]))`;
const WORDS = String.raw`(?<=[ \t])(?:in|and|or)${WORD_ENDS}(?!:)`;
const BINARY = String.raw`(?:${SYMBOLS}|${PLUS_OR_MINUS}|${WORDS})`;
const PATTERN = String.raw`(?:"[^"\n]*"|(?:%[\w.]*)?\{[^{}\n]{0,400}\}|\[[^\[\]\n]{0,400}\]|<<[^<>\n]{0,400}>>|${IN_PARENTHESES})`;
const OPERAND = String.raw`(?!${PATTERN}[ \t]*=(?![=~]))(?:${PATTERN}|:?\w+)`;
const UNARY = String.raw`(?:@|!|\^|&|~~~|[-+])(?=[ \t]*[\w({\[%])`;

const rules: DetectionRule[] = [
  {
    id: 'ex-module',
    label: 'defmodule／defprotocol／defimpl Xxx do … end',
    languages: ['elixir'],
    pattern: String.raw`^[ \t]*(?:defmodule|defprotocol|defimpl)${OPENS}(?<name>${EX_MODULE})`,
    kind: 'class',
    body: 'end',
    locateBody: elixirBody,
  },
  {
    id: 'ex-def',
    label: 'def／defp／defmacro xxx … end',
    languages: ['elixir'],
    pattern: String.raw`^[ \t]*${EX_DEF}${OPENS}(?<name>unquote${IN_PARENTHESES}|[a-z_]\w*[?!]?${WORD_ENDS})(?![ \t]*${BINARY})`,
    kind: 'function',
    body: 'end',
    locateBody: elixirFunctionBody,
    mergeClauses: true,
  },
  {
    id: 'ex-operator',
    label: 'def a + b … end',
    languages: ['elixir'],
    pattern: String.raw`^[ \t]*${EX_DEF}${OPENS}(?:${OPERAND}[ \t]*(?<name>${BINARY})|(?<otherName>${UNARY}))`,
    kind: 'function',
    body: 'end',
    locateBody: elixirFunctionBody,
    mergeClauses: true,
  },
  {
    id: 'ex-test',
    label: 'ExUnit 的 describe／test "…" do … end',
    languages: ['elixir'],
    pattern: String.raw`^[ \t]*(?:describe|test)${OPENS}"(?<name>[^"]+)"`,
    kind: 'block',
    body: 'end',
    locateBody: elixirTestBody,
  },
];

export const elixir: LanguageDef = {
  syntax: { elixir: 'elixir' },
  extensions: { '.ex': 'elixir', '.exs': 'elixir' },
  projectExtensions: ['ex', 'exs'],
  rules,
};
