import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const SHELL_LANGS = ['shellscript'];
const BRACE_BODY = String.raw`(?=\s*\{)`;

const rules: DetectionRule[] = [
  {
    id: 'sh-function',
    label: 'function xxx {}',
    languages: SHELL_LANGS,
    pattern: String.raw`^[ \t]*function[ \t]+(?<name>[^\s(){}<>|&;$'"\x60=#]+)[ \t]*(?:\([ \t]*\))?${BRACE_BODY}`,
    kind: 'function',
    body: 'brace',
  },
  {
    id: 'sh-fn',
    label: 'xxx() {}',
    languages: SHELL_LANGS,
    pattern: String.raw`^[ \t]*(?!function\b)(?<name>[A-Za-z_][\w.:-]*)[ \t]*\([ \t]*\)${BRACE_BODY}`,
    kind: 'function',
    body: 'brace',
  },
];

export const shell: LanguageDef = {
  syntax: { shellscript: 'shell' },
  extensions: { '.sh': 'shellscript', '.bash': 'shellscript', '.zsh': 'shellscript' },
  projectExtensions: ['sh', 'bash', 'zsh'],
  rules,
};
