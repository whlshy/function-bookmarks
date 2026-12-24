import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const SHELL_LANGS = ['shellscript'];
const BODY = String.raw`(?=\s*(?:[{(]|\[\[|(?:if|for|while|until|case|select)(?![\w.=/-])))`;

const rules: DetectionRule[] = [
  {
    id: 'sh-function',
    label: 'function xxx {}',
    languages: SHELL_LANGS,
    pattern: String.raw`^[ \t]*function[ \t]+(?<name>[^\s(){}<>|&;$'"\x60=#]+)[ \t]*(?:\([ \t]*\))?${BODY}`,
    kind: 'function',
    body: 'brace',
  },
  {
    id: 'sh-fn',
    label: 'xxx() {}',
    languages: SHELL_LANGS,
    pattern: String.raw`^[ \t]*(?!(?:function|for|if|while|until|case|in|esac|select|elif|then|do|done|else|fi|time|repeat|foreach)(?![\w.:-]))(?<name>[A-Za-z_][\w.:-]*)[ \t]*\([ \t]*\)${BODY}`,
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
