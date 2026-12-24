import { bodyAfterParameters } from '../bodyBrace';
import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const PHP_NAME = String.raw`(?<name>[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)`;
const PHP_ATTRIBUTES = String.raw`(?:#\[(?:[^[\]]|\[[^[\]]*\]){0,400}\][ \t]*)*`;
const PHP_FUNCTION = String.raw`function[ \t]+&?[ \t]*${PHP_NAME}\s*\(`;
const PHP_MODIFIER = String.raw`(?:(?:public|protected|private|static|abstract|final)[ \t]+)`;

const rules: DetectionRule[] = [
  {
    id: 'php-type',
    label: 'class／interface／trait／enum Xxx',
    languages: ['php'],
    pattern: String.raw`^[ \t]*${PHP_ATTRIBUTES}(?:(?:abstract|final|readonly)[ \t]+)*(?:class|interface|trait|enum)[ \t]+${PHP_NAME}`,
    flags: 'i',
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'php-method',
    label: 'class 內的 function xxx() {}',
    languages: ['php'],
    pattern: String.raw`^[ \t]*${PHP_ATTRIBUTES}${PHP_MODIFIER}*${PHP_FUNCTION}`,
    flags: 'i',
    kind: 'method',
    body: 'brace',
    locateBody: bodyAfterParameters('php'),
    within: ['class'],
  },
  {
    id: 'php-anonymous-method',
    label: '匿名類別內的 public function xxx() {}',
    languages: ['php'],
    pattern: String.raw`^[ \t]*${PHP_ATTRIBUTES}${PHP_MODIFIER}+${PHP_FUNCTION}`,
    flags: 'i',
    kind: 'method',
    body: 'brace',
    locateBody: bodyAfterParameters('php'),
  },
  {
    id: 'php-function',
    label: 'function xxx() {}',
    languages: ['php'],
    pattern: String.raw`^[ \t]*${PHP_ATTRIBUTES}${PHP_FUNCTION}`,
    flags: 'i',
    kind: 'function',
    body: 'brace',
    locateBody: bodyAfterParameters('php'),
  },
];

export const php: LanguageDef = {
  syntax: { php: 'php' },
  extensions: { '.php': 'php' },
  projectExtensions: ['php'],
  rules,
};
