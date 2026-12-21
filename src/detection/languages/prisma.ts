import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const rules: DetectionRule[] = [
  {
    id: 'prisma-type',
    label: 'model／enum／type／view Xxx {}',
    languages: ['prisma'],
    pattern: String.raw`^[ \t]*(?:model|enum|type|view)[ \t]+(?<name>[A-Za-z_]\w*)(?=\s*\{)`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'prisma-block',
    label: 'generator／datasource xxx {}',
    languages: ['prisma'],
    pattern: String.raw`^[ \t]*(?:generator|datasource)[ \t]+(?<name>[A-Za-z_]\w*)(?=\s*\{)`,
    kind: 'block',
    body: 'brace',
  },
];

export const prisma: LanguageDef = {
  syntax: { prisma: 'prisma' },
  extensions: { '.prisma': 'prisma' },
  projectExtensions: ['prisma'],
  rules,
};
