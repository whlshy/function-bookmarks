import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const MAKE_DIRECTIVE =
  'ifeq|ifneq|ifdef|ifndef|else|endif|include|-include|sinclude|vpath|export|unexport|override|private|undefine|define|endef';
const MAKE_CALL = String.raw`\$\((?:info|warning|error|eval|call|foreach|if|shell)\b`;
const MAKE_REF = String.raw`\$\((?:[^()\r\n]|\((?:[^()\r\n]|\([^()\r\n]*\))*\))*\)`;
const TARGET_ATOM = String.raw`(?:${MAKE_REF}|\$(?!\()|[^\s:=;#$])`;
const TARGET_VAR = String.raw`[ \t]*(?:(?:export|override|private)[ \t]+)*[^\s:=;#]+[ \t]*(?:::=|[:?+!]?=)`;

const rules: DetectionRule[] = [
  {
    id: 'make-define',
    label: 'define 名稱 … endef',
    languages: ['makefile'],
    pattern: String.raw`^ *(?:(?:export|override|private)[ \t]+)*define[ \t]+(?<name>[^\s:=?#]+)`,
    end: String.raw`^ *endef\b`,
    kind: 'macro',
    body: 'pair',
  },
  {
    id: 'make-target',
    label: 'target: deps',
    languages: ['makefile'],
    pattern: String.raw`^(?![ \t.])(?!(?:${MAKE_DIRECTIVE})(?:[ \t(]|$))(?!${MAKE_CALL})(?<name>${TARGET_ATOM}(?:[ \t]*${TARGET_ATOM})*)[ \t]*::?(?![:=])(?!${TARGET_VAR})`,
    kind: 'function',
    body: 'indentBlock',
  },
];

export const makefile: LanguageDef = {
  syntax: { makefile: 'makefile' },
  extensions: { '.mk': 'makefile', '.mak': 'makefile' },
  filenames: { Makefile: 'makefile', GNUmakefile: 'makefile' },
  filenamePatterns: { 'Makefile.*': 'makefile' },
  projectExtensions: ['mk', 'mak'],
  projectFilenames: ['Makefile', 'makefile', 'GNUmakefile', 'Makefile.*'],
  rules,
};
