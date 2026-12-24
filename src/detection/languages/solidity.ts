import { codeBefore, matchesAt, MAX_HEADER_SCAN } from '../bodyBrace';
import { lineEndOffset } from '../lines';
import { MaskedText } from '../maskedText';
import { allLetters } from '../names';
import { BodyLocation, DetectionRule } from '../types';
import { LanguageDef } from './define';

const ID = String.raw`[A-Za-z_$][\w$]*`;
const FUNCTION = String.raw`^[ \t]*function\s+(?<name>${ID})(?=\s*\()`;
const DECLARATION_FOLLOWS_RE = /\s*[\w{]/y;

const NEXT_DECLARATION_RE = allLetters(/[ \t]*(?:(?:abstract\s+)?contract\s+[\w$]|(?:interface|library|struct|enum|event|error|modifier|function)\s+[\w$]|(?:constructor|receive|fallback)\s*\()/y);

function declarationBody({ masked, closeOf }: MaskedText, { end }: { end: number }): BodyLocation {
  const limit = Math.min(masked.length, end + MAX_HEADER_SCAN);
  for (let i = end; i < limit; i++) {
    const ch = masked[i];
    if (ch === '{') {
      return i;
    }
    if (ch === ';' || ch === '}') {
      return { end: ch === ';' ? i + 1 : i };
    }
    if (ch === '\n' && matchesAt(NEXT_DECLARATION_RE, masked, i + 1)) {
      return { end: codeBefore(masked, i).length };
    }
    if (ch === '(' || ch === '[') {
      const close = closeOf(i);
      if (close === undefined) {
        break;
      }
      i = close;
    }
  }
  return { end: lineEndOffset(masked, end) };
}

const rules: DetectionRule[] = [
  {
    id: 'sol-type',
    label: 'contract／interface／library／struct／enum Xxx {}',
    languages: ['solidity'],
    pattern: String.raw`^[ \t]*(?:abstract\s+)?(?:contract|interface|library|struct|enum)\s+(?<name>${ID})(?=\s*(?:\{|(?:is|layout)\b))`,
    kind: 'class',
    body: 'brace',
    locateBody: declarationBody,
  },
  {
    id: 'sol-method',
    label: 'contract／interface／library 內的 function xxx()',
    languages: ['solidity'],
    pattern: FUNCTION,
    kind: 'method',
    body: 'brace',
    locateBody: declarationBody,
    within: ['class'],
  },
  {
    id: 'sol-function',
    label: '頂層與 assembly 裡的 function xxx()',
    languages: ['solidity'],
    pattern: FUNCTION,
    kind: 'function',
    body: 'brace',
    locateBody: declarationBody,
  },
  {
    id: 'sol-ctor',
    label: 'constructor()',
    languages: ['solidity'],
    pattern: String.raw`^[ \t]*(?<name>constructor)(?=\s*\()`,
    kind: 'method',
    body: 'brace',
    locateBody: declarationBody,
    within: ['class'],
  },
  {
    id: 'sol-special',
    label: 'receive()／fallback()',
    languages: ['solidity'],
    pattern: String.raw`^[ \t]*(?<name>receive|fallback)\s*\(`,
    kind: 'method',
    body: 'brace',
    within: ['class'],
    locateBody: ({ masked, closeOf }, { end }) => {
      const headerStart = (closeOf(end - 1) ?? masked.length) + 1;
      return matchesAt(DECLARATION_FOLLOWS_RE, masked, headerStart) ? headerStart : undefined;
    },
  },
  {
    id: 'sol-modifier',
    label: 'modifier xxx()',
    languages: ['solidity'],
    pattern: String.raw`^[ \t]*modifier\s+(?<name>${ID})(?=\s*(?:\(|virtual\b|override\b|\{|;))`,
    kind: 'method',
    body: 'brace',
    locateBody: declarationBody,
    within: ['class'],
  },
  {
    id: 'sol-event',
    label: 'event Xxx()',
    languages: ['solidity'],
    pattern: String.raw`^[ \t]*event\s+(?<name>${ID})(?=\s*\()`,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'sol-error',
    label: 'error Xxx()',
    languages: ['solidity'],
    pattern: String.raw`^[ \t]*error\s+(?<name>${ID})(?=\s*\()`,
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
