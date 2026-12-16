import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const HS_KW = 'module|import|where|let|in|do|of|case|if|then|else|data|type|newtype|class|instance|deriving|infixl|infixr|infix|foreign|default|pattern';
const HS_VAR = String.raw`(?!(?:${HS_KW})\b)[a-z_][\w']*`;
const EQ = String.raw`(?:^|[^=!<>/:])=(?![=>])`;
const HS_DECL = String.raw`(?=[ \t]*::|[^\n]*?(?:${EQ}|\|)|[^\n]*\n[ \t]+[^\n]*?(?:${EQ}|\|))`;

const rules: DetectionRule[] = [
  {
    id: 'hs-type',
    label: 'data／newtype／type／class Xxx',
    languages: ['haskell'],
    pattern: String.raw`^(?:data(?:[ \t]+family)?|newtype|type(?:[ \t]+family)?|class)[ \t]+(?:[^=\n]*?=>[ \t]*)?(?<name>[A-Z][\w']*)`,
    kind: 'class',
    body: 'indentBlock',
  },
  {
    id: 'hs-instance',
    label: 'instance Xxx Yyy where',
    languages: ['haskell'],
    pattern: String.raw`^instance[ \t]+(?:[^=\n]*?=>[ \t]*)?(?<name>[A-Z][\w'.]*(?:[ \t]+[^\n]*?)?)(?=[ \t]+where\b|[ \t]*\r?$)`,
    kind: 'class',
    body: 'indentBlock',
  },
  {
    id: 'hs-method',
    label: 'class／instance 內的 xxx :: …、xxx = …',
    languages: ['haskell'],
    pattern: String.raw`^[ \t]+(?<name>${HS_VAR})${HS_DECL}`,
    kind: 'method',
    body: 'indentBlock',
    within: ['class'],
    mergeClauses: true,
  },
  {
    id: 'hs-function',
    label: '頂層的 xxx :: …、xxx args = …（簽名與各段等式合併）',
    languages: ['haskell'],
    pattern: String.raw`^(?<name>${HS_VAR})${HS_DECL}`,
    kind: 'function',
    body: 'indentBlock',
    mergeClauses: true,
  },
];

export const haskell: LanguageDef = {
  syntax: { haskell: 'haskell' },
  extensions: { '.hs': 'haskell' },
  projectExtensions: ['hs'],
  rules,
};
