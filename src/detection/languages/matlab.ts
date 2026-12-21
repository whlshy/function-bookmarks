import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const MATLAB_FN = String.raw`^[ \t]*function(?:[ \t]+|(?=\[))(?:(?:\[[^\]]*\]|[A-Za-z_]\w*)[ \t]*=[ \t]*)?(?<name>[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)(?=[ \t]*(?:\(|\.\.\.|;|\r?$))`;

const rules: DetectionRule[] = [
  {
    id: 'matlab-class',
    label: 'classdef Xxx … end',
    languages: ['matlab'],
    pattern: String.raw`^[ \t]*classdef(?:[ \t]*\([^)\r\n]*\))?[ \t]+(?<name>[A-Za-z_]\w*)`,
    kind: 'class',
    body: 'blockEnd',
  },
  {
    id: 'matlab-method',
    label: 'classdef 內的 function xxx … end',
    languages: ['matlab'],
    pattern: MATLAB_FN,
    kind: 'method',
    body: 'blockEnd',
    within: ['class'],
  },
  {
    id: 'matlab-function',
    label: 'function xxx',
    languages: ['matlab'],
    pattern: MATLAB_FN,
    kind: 'function',
    body: 'blockEnd',
  },
  {
    id: 'matlab-section',
    label: '%% 區段標題',
    languages: ['matlab'],
    pattern: String.raw`^[ \t]*%%[ \t]+(?<name>[^\r\n]*?\S)[ \t]*\r?$`,
    matchRaw: true,
    kind: 'heading',
    body: 'line',
  },
];

export const matlab: LanguageDef = {
  syntax: { matlab: 'matlab' },
  extensions: {},
  projectExtensions: [],
  rules,
};
