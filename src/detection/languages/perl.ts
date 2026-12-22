import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const QUAL_NAME = String.raw`[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*`;
const SUB_HEADER = String.raw`(?:[ \t\r\n]|:[ \t]*[A-Za-z_]\w*|\((?:[^()]|\([^()]*\))*\))*\{`;

const rules: DetectionRule[] = [
  {
    id: 'perl-package',
    label: 'package Name;／package Name {}',
    languages: ['perl'],
    pattern: String.raw`^[ \t]*package[ \t]+(?<name>${QUAL_NAME})(?=[ \t]*(?:v?\d[\d._]*[ \t]*)?[;{])`,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'perl-sub',
    label: 'sub name {}',
    languages: ['perl'],
    pattern: String.raw`^[ \t]*(?:(?:my|our|state|async)[ \t]+)*sub[ \t]+(?<name>${QUAL_NAME})(?=${SUB_HEADER})`,
    kind: 'function',
    body: 'brace',
  },
];

export const perl: LanguageDef = {
  syntax: { perl: 'perl' },
  extensions: { '.pl': 'perl', '.pm': 'perl' },
  projectExtensions: ['pl', 'pm'],
  rules,
};
