import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const GD_ATTR = String.raw`(?:@[A-Za-z_]\w*(?:\([^)\n]*\))?[ \t]+)*`;

const rules: DetectionRule[] = [
  {
    id: 'gd-class-name',
    label: 'class_name Xxx',
    languages: ['gdscript'],
    pattern: String.raw`^[ \t]*${GD_ATTR}class_name[ \t]+(?<name>[A-Za-z_]\w*)`,
    kind: 'class',
    body: 'line',
  },
  {
    id: 'gd-class',
    label: 'class Xxx:',
    languages: ['gdscript'],
    pattern: String.raw`^[ \t]*class[ \t]+(?<name>[A-Za-z_]\w*)(?=[ \t]*(?:extends[ \t]+[^:\r\n]+)?:)`,
    kind: 'class',
    body: 'indent',
  },
  {
    id: 'gd-method',
    label: 'class 內的 func xxx():',
    languages: ['gdscript'],
    pattern: String.raw`^[ \t]*${GD_ATTR}(?:static[ \t]+)?func[ \t]+(?<name>[A-Za-z_]\w*)(?=[ \t]*\()`,
    kind: 'method',
    body: 'indent',
    within: ['class'],
  },
  {
    id: 'gd-func',
    label: 'func xxx():',
    languages: ['gdscript'],
    pattern: String.raw`^[ \t]*${GD_ATTR}(?:static[ \t]+)?func[ \t]+(?<name>[A-Za-z_]\w*)(?=[ \t]*\()`,
    kind: 'function',
    body: 'indent',
  },
  {
    id: 'gd-signal',
    label: 'signal xxx',
    languages: ['gdscript'],
    pattern: String.raw`^[ \t]*signal[ \t]+(?<name>[A-Za-z_]\w*)(?=[ \t]*(?:\(|$|\r?\n))`,
    kind: 'block',
    body: 'line',
  },
  {
    id: 'gd-enum',
    label: 'enum Xxx {}',
    languages: ['gdscript'],
    pattern: String.raw`^[ \t]*enum[ \t]+(?<name>[A-Za-z_]\w*)(?=[ \t\r\n]*\{)`,
    kind: 'class',
    body: 'brace',
  },
];

export const gdscript: LanguageDef = {
  syntax: { gdscript: 'python' },
  extensions: { '.gd': 'gdscript' },
  projectExtensions: ['gd'],
  rules,
};
