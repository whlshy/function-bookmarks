import { KOTLIN_MODIFIERS, kotlinConstructorBody, kotlinFunctionBody, kotlinTypeBody } from '../kotlinEnd';
import { DetectionRule } from '../types';
import { LanguageDef } from './define';
import { ARGUMENTS, NOT_TWO_WORDS, TYPE_ARGUMENTS } from './fragments';

const KT_NAME = String.raw`(?:[A-Za-z_]\w*|\x60[^\x60\n]+\x60)`;
const KT_ANNOTATION = String.raw`(?:@(?:\w+:)?(?:${KT_NAME}(?:\.${KT_NAME})*(?:${TYPE_ARGUMENTS}(?:${ARGUMENTS})?[ \t]*|${ARGUMENTS}[ \t]*|[ \t]+)|\[[^\]]*\][ \t]*)|context[ \t]*${ARGUMENTS}[ \t]*)`;
const KT_NEXT_DECLARATION = String.raw`(?:${KOTLIN_MODIFIERS}|fun|val|var|class|interface|object|typealias)\b`;
const KT_RECEIVER = String.raw`(?:(?:${KT_NAME}(?:${TYPE_ARGUMENTS})?|${ARGUMENTS})(?:\s*\?+)?\s*\.\s*)*`;
const KOTLIN_FUN = String.raw`^[ \t]*(?:${KT_ANNOTATION}|(?:${KOTLIN_MODIFIERS})[ \t]+)*fun(?:\s*${TYPE_ARGUMENTS}\s*|\s+)${KT_ANNOTATION}*${KT_RECEIVER}${NOT_TWO_WORDS}(?<name>${KT_NAME})(?!\w|\s*(?:${TYPE_ARGUMENTS}\s*)?(?:\?+\s*)?\.)`;

const rules: DetectionRule[] = [
  {
    id: 'kt-type',
    label: 'class／interface／object Xxx',
    languages: ['kotlin'],
    pattern: String.raw`^[ \t]*(?:${KT_ANNOTATION}|(?:${KOTLIN_MODIFIERS}|fun)[ \t]+)*(?:class|interface|object)(?:[ \t]+|(?<!\bcompanion[ \t]+object)\s+(?!${KT_NEXT_DECLARATION}))(?<name>${KT_NAME})`,
    kind: 'class',
    body: 'brace',
    optionalBody: true,
    locateBody: kotlinTypeBody,
  },
  {
    id: 'kt-method',
    label: 'class 內的 fun xxx()',
    languages: ['kotlin'],
    pattern: KOTLIN_FUN,
    kind: 'method',
    body: 'brace',
    optionalBody: true,
    within: ['class'],
    locateBody: kotlinFunctionBody,
  },
  {
    id: 'kt-ctor',
    label: 'class 內的 constructor()',
    languages: ['kotlin'],
    pattern: String.raw`^[ \t]*(?:${KT_ANNOTATION}|(?:${KOTLIN_MODIFIERS})[ \t]+)*(?<name>constructor)(?=\s*\()`,
    kind: 'method',
    body: 'brace',
    optionalBody: true,
    within: ['class'],
    locateBody: kotlinConstructorBody,
  },
  {
    id: 'kt-fun',
    label: 'fun xxx()',
    languages: ['kotlin'],
    pattern: KOTLIN_FUN,
    kind: 'function',
    body: 'brace',
    optionalBody: true,
    locateBody: kotlinFunctionBody,
  },
];

export const kotlin: LanguageDef = {
  syntax: { kotlin: 'kotlin' },
  extensions: { '.kt': 'kotlin', '.kts': 'kotlin' },
  projectExtensions: ['kt', 'kts'],
  rules,
};
