import { RUBY_METHOD, RUBY_NAME } from '../rubyNames';
import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const RUBY_DEF = String.raw`^[ \t]*(?:[a-z_]\w*[ \t]+){0,3}def[ \t]+(?<name>${RUBY_METHOD})`;

const rules: DetectionRule[] = [
  {
    id: 'rb-class',
    label: 'class／module Xxx … end',
    languages: ['ruby'],
    pattern: String.raw`^[ \t]*(?:class|module)[ \t]+(?<name>(?:::)?(?:${RUBY_NAME}::)*[A-Z\u0080-\uffff][\w\u0080-\uffff]*)`,
    kind: 'class',
    body: 'end',
  },
  {
    id: 'rb-method',
    label: 'class 內的 def xxx … end',
    languages: ['ruby'],
    pattern: RUBY_DEF,
    kind: 'method',
    body: 'end',
    within: ['class'],
  },
  {
    id: 'rb-def',
    label: 'def xxx … end',
    languages: ['ruby'],
    pattern: RUBY_DEF,
    kind: 'function',
    body: 'end',
  },
];

export const ruby: LanguageDef = {
  syntax: { ruby: 'ruby' },
  extensions: { '.rb': 'ruby', '.rake': 'ruby' },
  projectExtensions: ['rb', 'rake'],
  rules,
};
