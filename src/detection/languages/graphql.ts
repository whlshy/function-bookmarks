import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const DECL = String.raw`^[ \t]*(?:extend[ \t]+)?(?:type|interface|input|enum|scalar)[ \t]+(?<name>[A-Za-z_]\w*)(?=[ \t]*(?:\{|@|implements\b|\r?$))`;
const NEXT_DECL = String.raw`^[ \t]*(?:extend|schema|type|interface|input|enum|scalar|union|directive|query|mutation|subscription|fragment)\b`;
const HAS_FIELDS = String.raw`(?:(?!${NEXT_DECL})[^{}])*\{`;

const rules: DetectionRule[] = [
  {
    id: 'graphql-type',
    label: 'type／interface／input／enum Xxx {}（含 extend）',
    languages: ['graphql'],
    pattern: `${DECL}(?=${HAS_FIELDS})`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'graphql-scalar',
    label: 'scalar 與沒有欄位的宣告',
    languages: ['graphql'],
    pattern: `${DECL}(?!${HAS_FIELDS})`,
    kind: 'class',
    body: 'line',
  },
  {
    id: 'graphql-union',
    label: 'union Xxx = A | B（含 extend）',
    languages: ['graphql'],
    pattern: String.raw`^[ \t]*(?:extend[ \t]+)?union[ \t]+(?<name>[A-Za-z_]\w*)(?:[ \t]+@[^=\r\n]*)?(?:\s*=\s*(?:\|\s*)?[A-Za-z_]\w*(?:\s*\|\s*[A-Za-z_]\w*)*)?`,
    kind: 'class',
    body: 'line',
  },
  {
    id: 'graphql-operation',
    label: 'query／mutation／subscription 具名操作',
    languages: ['graphql'],
    pattern: String.raw`^[ \t]*(?:query|mutation|subscription)[ \t]+(?<name>[A-Za-z_]\w*)(?=[ \t]*(?:\(|@|\{|\r?$))`,
    kind: 'function',
    body: 'brace',
  },
  {
    id: 'graphql-fragment',
    label: 'fragment Xxx on Type {}',
    languages: ['graphql'],
    pattern: String.raw`^[ \t]*fragment[ \t]+(?<name>[A-Za-z_]\w*)[ \t]+on[ \t]+[A-Za-z_]\w*`,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'graphql-directive',
    label: 'directive @xxx',
    languages: ['graphql'],
    pattern: String.raw`^[ \t]*directive[ \t]+@(?<name>[A-Za-z_]\w*)`,
    kind: 'macro',
    body: 'line',
  },
];

export const graphql: LanguageDef = {
  syntax: { graphql: 'graphql' },
  extensions: { '.graphql': 'graphql', '.gql': 'graphql', '.graphqls': 'graphql' },
  projectExtensions: ['graphql', 'gql', 'graphqls'],
  rules,
};
