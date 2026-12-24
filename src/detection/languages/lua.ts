import { luaBody } from '../luaEnd';
import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const N = String.raw`[A-Za-z_]\w*`;
const DOTTED = String.raw`${N}(?:\s*\.\s*${N}){0,40}`;

const rules: DetectionRule[] = [
  {
    id: 'lua-method',
    label: 'function M:xxx() … end',
    languages: ['lua'],
    pattern: String.raw`^[ \t]*function\s+(?<name>${DOTTED}\s*:\s*${N})\s*\(`,
    kind: 'method',
    body: 'end',
    locateBody: luaBody,
  },
  {
    id: 'lua-function',
    label: 'function xxx() … end／local function xxx() … end',
    languages: ['lua'],
    pattern: String.raw`^[ \t]*(?:local\s+)?function\s+(?<name>${DOTTED})\s*\(`,
    kind: 'function',
    body: 'end',
    locateBody: luaBody,
  },
  {
    id: 'lua-assign',
    label: 'xxx = function() … end',
    languages: ['lua'],
    pattern: String.raw`^[ \t]*(?:local\s+)?(?<name>${DOTTED})(?:\s*<\s*${N}\s*>)?\s*=\s*function\s*\(`,
    kind: 'function',
    body: 'end',
    locateBody: luaBody,
  },
];

export const lua: LanguageDef = {
  syntax: { lua: 'lua' },
  extensions: { '.lua': 'lua' },
  projectExtensions: ['lua'],
  rules,
};
