import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const rules: DetectionRule[] = [
  {
    id: 'bat-label',
    label: ':label',
    languages: ['bat'],
    pattern: String.raw`^[ \t]*:(?!:)(?<name>[^\s:+=,;<>|&()]+)`,
    kind: 'function',
    body: 'heading',
  },
];

export const bat: LanguageDef = {
  syntax: { bat: 'bat' },
  extensions: { '.bat': 'bat', '.cmd': 'bat' },
  projectExtensions: ['bat', 'cmd'],
  rules,
};
