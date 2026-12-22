import { DetectionRule } from '../types';
import { LanguageDef } from './define';
import { JVM_TYPE, J_KW } from './fragments';

const CS_ATTRS = String.raw`(?:\[[^\]\n]*\][ \t]*)*`;
const CS_MOD = String.raw`(?:(?:public|protected|private|internal|static|abstract|sealed|virtual|override|async|extern|unsafe|new|partial|readonly|ref|file|required|const|volatile)[ \t]+)*`;

const rules: DetectionRule[] = [
  {
    id: 'cs-namespace',
    label: 'namespace Xxx',
    languages: ['csharp'],
    pattern: String.raw`^[ \t]*namespace[ \t]+(?<name>[A-Za-z_][\w.]*)`,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'cs-type',
    label: 'class／struct／interface／enum／record Xxx',
    languages: ['csharp'],
    pattern: String.raw`^[ \t]*${CS_ATTRS}${CS_MOD}(?:class|struct|interface|enum|record(?:[ \t]+(?:class|struct))?)[ \t]+(?<name>[A-Za-z_]\w*)`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'cs-method',
    label: 'class 內的 Type Xxx() {}／=> …',
    languages: ['csharp'],
    pattern: String.raw`^[ \t]*${CS_ATTRS}${CS_MOD}(?!(?:${J_KW}|await|using|lock|foreach|fixed|checked|unchecked)\b)${JVM_TYPE}\??[ \t]+(?!(?:${J_KW})\b)(?<name>[A-Za-z_]\w*)[ \t]*(?:<[^>\n]*>)?[ \t]*\((?=[^;{}]*(?:\{|=>))`,
    kind: 'method',
    body: 'brace',
    within: ['class'],
  },
  {
    id: 'cs-ctor',
    label: 'class 內的建構子 Xxx() {}',
    languages: ['csharp'],
    pattern: String.raw`^[ \t]*${CS_ATTRS}(?:(?:public|protected|private|internal|static|extern|unsafe)[ \t]+)*(?<name>[A-Za-z_]\w*)[ \t]*\((?=[^;{}]*(?:\{|=>))`,
    kind: 'method',
    body: 'brace',
    within: ['class'],
    isConstructor: true,
  },
];

export const csharp: LanguageDef = {
  syntax: { csharp: 'csharp' },
  extensions: { '.cs': 'csharp' },
  projectExtensions: ['cs'],
  rules,
};
