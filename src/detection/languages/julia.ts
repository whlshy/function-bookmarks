import { JULIA_NAME_CHAR, JULIA_NAME_START } from '../juliaNames';
import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const JL_ID = `[${JULIA_NAME_START}][!${JULIA_NAME_CHAR}]*`;
const JL_WORD_END = `(?![!${JULIA_NAME_CHAR}])`;
const JL_QUAL = String.raw`${JL_ID}(?:\.${JL_ID})*`;
const JL_KW =
  'if|elseif|else|for|while|try|catch|finally|begin|let|quote|do|end|return|break|continue|local|global|const|export|import|using|struct|mutable|abstract|primitive|type|module|baremodule|function|macro|where|in|isa|true|false';
const JL_PARAMS = String.raw`\((?:[^()\r\n]|\((?:[^()\r\n]|\([^()\r\n]*\))*\))*\)`;
const JL_RET = String.raw`(?:[ \t]*::[ \t]*(?:${JL_ID}(?:\.${JL_ID})*(?:\{[^}\r\n]*\})?|\([^)\r\n]*\)))?`;
const JL_WHERE = String.raw`(?:[ \t]+where[ \t]+(?:\{[^}\r\n]*\}|[^\s=\r\n]+))*`;

const rules: DetectionRule[] = [
  {
    id: 'julia-module',
    label: 'module／baremodule Xxx … end',
    languages: ['julia'],
    pattern: String.raw`^[ \t]*(?:bare)?module[ \t]+(?<name>${JL_ID})${JL_WORD_END}`,
    kind: 'block',
    body: 'blockEnd',
  },
  {
    id: 'julia-struct',
    label: 'struct／mutable struct Xxx … end',
    languages: ['julia'],
    pattern: String.raw`^[ \t]*(?:mutable[ \t]+)?struct[ \t]+(?<name>${JL_ID})${JL_WORD_END}`,
    kind: 'class',
    body: 'blockEnd',
  },
  {
    id: 'julia-abstract-type',
    label: 'abstract type／primitive type Xxx … end',
    languages: ['julia'],
    pattern: String.raw`^[ \t]*(?:abstract|primitive)[ \t]+type[ \t]+(?<name>${JL_ID})${JL_WORD_END}`,
    kind: 'class',
    body: 'blockEnd',
  },
  {
    id: 'julia-macro',
    label: 'macro xxx(…) … end',
    languages: ['julia'],
    pattern: String.raw`^[ \t]*macro[ \t]+(?<name>${JL_ID})(?=[ \t]*\()`,
    kind: 'macro',
    body: 'blockEnd',
  },
  {
    id: 'julia-function',
    label: 'function xxx(…) … end',
    languages: ['julia'],
    pattern: String.raw`^[ \t]*function[ \t]+(?<name>${JL_QUAL})(?=[ \t]*(?:\(|\{|end${JL_WORD_END}))`,
    kind: 'function',
    body: 'blockEnd',
  },
  {
    id: 'julia-short-fn',
    label: 'xxx(…) = …',
    languages: ['julia'],
    pattern: String.raw`^[ \t]*(?!(?:${JL_KW})${JL_WORD_END})(?<name>${JL_QUAL})(?:\{[^}\r\n]*\})?[ \t]*${JL_PARAMS}${JL_RET}${JL_WHERE}[ \t]*=(?![=>])`,
    kind: 'function',
    body: 'blockEnd',
    optionalBody: true,
  },
];

export const julia: LanguageDef = {
  syntax: { julia: 'julia' },
  extensions: { '.jl': 'julia' },
  projectExtensions: ['jl'],
  patternsAsWritten: true,
  rules,
};
