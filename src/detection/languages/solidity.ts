import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const ID = String.raw`[A-Za-z_$][\w$]*`;

const rules: DetectionRule[] = [
  {
    id: 'sol-type',
    label: 'contract／interface／library／struct／enum Xxx {}',
    languages: ['solidity'],
    pattern: String.raw`^[ \t]*(?:abstract[ \t]+)?(?:contract|interface|library|struct|enum)[ \t]+(?<name>${ID})(?=[ \t]*(?:is[^{;=]*)?\s*\{)`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'sol-method',
    label: 'contract／interface／library 內的 function xxx()',
    languages: ['solidity'],
    pattern: String.raw`^[ \t]*function[ \t]+(?<name>${ID})(?=[ \t]*\()`,
    kind: 'method',
    body: 'brace',
    within: ['class'],
  },
  {
    id: 'sol-function',
    label: '頂層 function xxx()',
    languages: ['solidity'],
    pattern: String.raw`^[ \t]*function[ \t]+(?<name>${ID})(?=[ \t]*\()`,
    kind: 'function',
    body: 'brace',
  },
  {
    id: 'sol-ctor',
    label: 'constructor()',
    languages: ['solidity'],
    pattern: String.raw`^[ \t]*(?<name>constructor)(?=[ \t]*\()`,
    kind: 'method',
    body: 'brace',
    within: ['class'],
  },
  {
    id: 'sol-special',
    label: 'receive()／fallback()',
    languages: ['solidity'],
    pattern: String.raw`^[ \t]*(?<name>receive|fallback)(?=[ \t]*\([^)]*\)[ \t\r\n]*(?:external|payable|virtual|override|returns|\{|;))`,
    kind: 'method',
    body: 'brace',
    within: ['class'],
  },
  {
    id: 'sol-modifier',
    label: 'modifier xxx()',
    languages: ['solidity'],
    pattern: String.raw`^[ \t]*modifier[ \t]+(?<name>${ID})(?=[ \t]*(?:\(|virtual\b|override\b|\{|;))`,
    kind: 'method',
    body: 'brace',
    within: ['class'],
  },
  {
    id: 'sol-event',
    label: 'event Xxx()',
    languages: ['solidity'],
    pattern: String.raw`^[ \t]*event[ \t]+(?<name>${ID})(?=[ \t]*\()`,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'sol-error',
    label: 'error Xxx()',
    languages: ['solidity'],
    pattern: String.raw`^[ \t]*error[ \t]+(?<name>${ID})(?=[ \t]*\()`,
    kind: 'block',
    body: 'brace',
  },
];

export const solidity: LanguageDef = {
  syntax: { solidity: 'solidity' },
  extensions: { '.sol': 'solidity' },
  projectExtensions: ['sol'],
  rules,
};
