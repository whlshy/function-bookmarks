import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const FS_ATTR = String.raw`(?:\[[^\]\r\n]*\][ \t]+)*`;
const TICKS = '``';
const fsName = (special: string) =>
  String.raw`(?:${TICKS}(?=[^${TICKS}\r\n]+${TICKS}))?(?<name>(?<=${TICKS})[^${TICKS}\r\n]+|[A-Za-z_][\w']*|${special})(?:${TICKS})?`;
const FS_ACCESS = '(?:public|private|internal)';
const FS_FN_BY_ARGS = String.raw`[A-Z][\w']*[ \t]+(?!${FS_ACCESS}\b)[a-z_\[]`;
const FS_LET_MOD = String.raw`(?:(?:\[[^\]\r\n]*\]|rec|inline|public|private|internal)[ \t]+)*`;

const rules: DetectionRule[] = [
  {
    id: 'fsharp-namespace',
    label: 'namespace Xxx',
    languages: ['fsharp'],
    pattern: String.raw`^[ \t]*namespace[ \t]+(?:rec[ \t]+)?(?<name>[A-Za-z_][\w.]*)`,
    kind: 'block',
    body: 'indentBlock',
  },
  {
    id: 'fsharp-module',
    label: 'module Xxx',
    languages: ['fsharp'],
    pattern: String.raw`^[ \t]*module[ \t]+(?:(?:rec|public|private|internal)[ \t]+)*(?<name>[A-Za-z_][\w.]*)(?=[ \t]*(?:=[ \t]*)?\r?$)`,
    kind: 'block',
    body: 'indentBlock',
  },
  {
    id: 'fsharp-type',
    label: 'type Xxx／and Xxx',
    languages: ['fsharp'],
    pattern: String.raw`^[ \t]*(?:type|and(?=[ \t]+(?:\[[^\]\r\n]*\][ \t]+)*(?:${FS_ACCESS}[ \t]+)?[A-Z])(?![ \t]+${FS_FN_BY_ARGS}))[ \t]+${FS_ATTR}(?:${FS_ACCESS}[ \t]+)?(?<name>[A-Za-z_][\w']*)`,
    kind: 'class',
    body: 'indentBlock',
  },
  {
    id: 'fsharp-member',
    label: 'type 內的 member／static member／override／abstract',
    languages: ['fsharp'],
    pattern: String.raw`^[ \t]*${FS_ATTR}(?:(?:static|override|default|abstract)[ \t]+(?:member[ \t]+)?|member[ \t]+)(?:(?:inline|public|private|internal|val)[ \t]+)*(?:[A-Za-z_]\w*\.)?${fsName(String.raw`\([^()\r\n]+\)`)}`,
    kind: 'method',
    body: 'indentBlock',
    within: ['class'],
  },
  {
    id: 'fsharp-let',
    label: 'let／let rec／and 帶參數的函式',
    languages: ['fsharp'],
    pattern: String.raw`^[ \t]*(?:let|and(?=[ \t]+(?:(?!(?:get|set)\b|${FS_ATTR}(?:${FS_ACCESS}[ \t]+)?[A-Z])[a-z_\[(${TICKS}]|${FS_FN_BY_ARGS})))[ \t]+${FS_LET_MOD}(?!(?:mutable|rec|inline|public|private|internal|_|Some|ValueSome|Ok|Error)\b)${fsName(String.raw`\(\|[^()\r\n]+\|\)|\([^()\w\s]+\)`)}(?:<[^>\r\n]*>)?(?=[ \t]*\(|[ \t]*\r?\n[ \t]+(?!(?:as|when|with|in|of)\b)[A-Za-z_(\[]|[ \t]+(?!(?:as|when|with|in|of)\b)[A-Za-z_\[\{]|[ \t]*(?::[^=\r\n]+)?=\s*(?:fun|function)\b)`,
    kind: 'function',
    body: 'indentBlock',
  },
];

export const fsharp: LanguageDef = {
  syntax: { fsharp: 'fsharp' },
  extensions: { '.fs': 'fsharp', '.fsi': 'fsharp', '.fsx': 'fsharp' },
  projectExtensions: ['fs', 'fsi', 'fsx'],
  rules,
};
