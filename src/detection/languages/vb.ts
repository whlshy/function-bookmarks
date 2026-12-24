import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const VB_LANGS = ['vb', 'vba', 'vb6', 'vbscript', 'vbs'];
const VB_WS = String.raw`(?:[ \t]+(?:_[ \t]*\r?\n[ \t]*)*)`;
const VB_ATTR = String.raw`(?:<[^>\r\n]+>${VB_WS}){0,30}`;
const VB_MOD = String.raw`(?:(?:public|private|protected|friend|static|shared|overridable|notoverridable|overrides|overloads|shadows|mustoverride|mustinherit|notinheritable|partial|readonly|writeonly|default|async|iterator|widening|narrowing|global)${VB_WS}){0,6}`;
const VB_PROC = String.raw`^[ \t]*${VB_ATTR}${VB_MOD}(?:sub|function)${VB_WS}(?<name>[A-Za-z_]\w*)\b`;
const VB_PROP = String.raw`^[ \t]*${VB_ATTR}${VB_MOD}property${VB_WS}(?:(?:get|let|set)${VB_WS})?(?<name>[A-Za-z_]\w*)\b`;

const rules: DetectionRule[] = [
  {
    id: 'vb-namespace',
    label: 'Namespace Xxx … End Namespace',
    languages: VB_LANGS,
    pattern: String.raw`^[ \t]*${VB_ATTR}${VB_MOD}namespace${VB_WS}(?<name>[A-Za-z_][\w.]*)\b`,
    flags: 'i',
    kind: 'block',
    body: 'blockEnd',
  },
  {
    id: 'vb-module',
    label: 'Module Xxx … End Module',
    languages: VB_LANGS,
    pattern: String.raw`^[ \t]*${VB_ATTR}${VB_MOD}module${VB_WS}(?<name>[A-Za-z_]\w*)\b`,
    flags: 'i',
    kind: 'block',
    body: 'blockEnd',
  },
  {
    id: 'vb-type',
    label: 'Class／Structure／Interface／Enum Xxx',
    languages: VB_LANGS,
    pattern: String.raw`^[ \t]*${VB_ATTR}${VB_MOD}(?:class|structure|interface|enum)${VB_WS}(?<name>[A-Za-z_]\w*)\b`,
    flags: 'i',
    kind: 'class',
    body: 'blockEnd',
  },
  {
    id: 'vb-udt',
    label: 'Type Xxx … End Type',
    languages: ['vba', 'vb6'],
    pattern: String.raw`^[ \t]*(?:(?:public|private|global)${VB_WS})?type${VB_WS}(?<name>[A-Za-z_]\w*)[ \t]*\r?$`,
    end: String.raw`^[ \t]*end[ \t]+type\b`,
    flags: 'i',
    kind: 'class',
    body: 'pair',
  },
  {
    id: 'vb-method',
    label: '型別內的 Sub／Function',
    languages: VB_LANGS,
    pattern: VB_PROC,
    flags: 'i',
    kind: 'method',
    body: 'blockEnd',
    within: ['class'],
  },
  {
    id: 'vb-function',
    label: 'Sub／Function',
    languages: VB_LANGS,
    pattern: VB_PROC,
    flags: 'i',
    kind: 'function',
    body: 'blockEnd',
  },
  {
    id: 'vb-property-method',
    label: '型別內的 Property',
    languages: VB_LANGS,
    pattern: VB_PROP,
    flags: 'i',
    kind: 'method',
    body: 'blockEnd',
    within: ['class'],
  },
  {
    id: 'vb-property',
    label: 'Property',
    languages: VB_LANGS,
    pattern: VB_PROP,
    flags: 'i',
    kind: 'function',
    body: 'blockEnd',
  },
  {
    id: 'vb-declare',
    label: 'Declare Sub／Function',
    languages: VB_LANGS,
    pattern: String.raw`^[ \t]*${VB_ATTR}(?:(?:public|private|friend)${VB_WS})?declare${VB_WS}(?:(?:ptrsafe|ansi|unicode|auto)${VB_WS})*(?:sub|function)${VB_WS}(?<name>[A-Za-z_]\w*)\b`,
    flags: 'i',
    kind: 'function',
    body: 'line',
  },
];

export const vb: LanguageDef = {
  syntax: { vb: 'vb', vba: 'vb', vb6: 'vb', vbscript: 'vb', vbs: 'vb' },
  extensions: { '.vb': 'vb', '.bas': 'vba', '.vbs': 'vbscript' },
  projectExtensions: ['vb', 'bas', 'vbs'],
  rules,
};
