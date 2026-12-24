import { dartConstructorBody, dartFunctionBody } from '../dartBody';
import { DetectionRule } from '../types';
import { LanguageDef } from './define';
import { AFTER_TYPE, ANNOTATIONS, PARAMS } from './fragments';

const D_RESERVED = 'if|else|for|while|do|switch|case|return|new|throw|try|catch|finally|assert|var|final|const|is|in|rethrow|super|this|with|extends|break|continue|class|enum|default|null|true|false';
const D_NOT_TYPE = `${D_RESERVED}|await|yield|class|mixin|extension|import|export|part|library|late|as|implements|on|show|hide|typedef|operator|get|set|factory|static|external|abstract|covariant|required`;
const D_ID = String.raw`[A-Za-z_$][\w$]*`;
const D_TYPE_TEXT = String.raw`(?:[^;{}<>]|(?<=[(,]\s*)\{|\}(?=\s*\))){0,400}`;
const nested = (depth: number): string => (depth === 0 ? '' : String.raw`<${D_TYPE_TEXT}${depth > 1 ? `(?:${nested(depth - 1)}${D_TYPE_TEXT})*` : ''}>`);
const D_GENERIC = nested(5);
const D_RECORD = String.raw`\((?:[^();]|\([^();]*\)){0,1000}\)`;
const D_FUNCTION_TYPE = String.raw`(?:\s*\bFunction(?:${D_GENERIC})?\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\??)*`;
const D_TYPE = String.raw`(?:(?!(?:${D_NOT_TYPE}|Function)(?![\w$]))${D_ID}(?:\.${D_ID})?(?:${D_GENERIC})?|${D_RECORD}|Function(?![\w$]|\s*[<(])|(?=Function\b))\??${D_FUNCTION_TYPE}`;
const D_MOD = String.raw`(?:(?:static|external|abstract)\s+){0,3}`;
const D_BODY = String.raw`(?=\s*(?:(?:async(?:[ \t]*\*)?|sync[ \t]*\*)\s*)?(?:\{|=>))`;
const D_OPERATOR = String.raw`operator[ \t]*(?:==|\[\]=?|~/|<<|>>>?|[<>]=?|[-+*/%&|^~])`;
const D_FUNC = String.raw`^[ \t]*${ANNOTATIONS}${D_MOD}(?:${D_TYPE}${AFTER_TYPE})?(?:(?<otherName>${D_OPERATOR})|(?!(?:${D_RESERVED}|void|Function|operator(?=\s*<))(?![\w$]))(?<name>${D_ID}))(?=\s*[<(])`;

const D_GETTER = String.raw`^[ \t]*${ANNOTATIONS}${D_MOD}(?:${D_TYPE}${AFTER_TYPE})?get[ \t]+(?<name>${D_ID})${D_BODY}`;
const D_SETTER = String.raw`^[ \t]*${ANNOTATIONS}${D_MOD}(?:${D_TYPE}${AFTER_TYPE})?set[ \t]+(?<name>${D_ID})[ \t]*${PARAMS}${D_BODY}`;

const rules: DetectionRule[] = [
  {
    id: 'dart-type',
    label: 'class／mixin／enum／extension Xxx',
    languages: ['dart'],
    pattern: String.raw`^[ \t]*${ANNOTATIONS}(?:(?:abstract|base|final|interface|sealed|mixin)[ \t]+)*(?:(?:class|mixin|enum)${AFTER_TYPE}|extension[ \t]+type[ \t]+(?:const[ \t]+)?(?!on\b[ \t]*[^(<\s])|extension[ \t]+(?!on\b))(?<name>${D_ID})`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'dart-ctor',
    label: 'class 內的建構子 Xxx()／Xxx.named()／factory Xxx()',
    languages: ['dart'],
    pattern: String.raw`^[ \t]*${ANNOTATIONS}(?:(?:const|factory|external)\s+){0,3}(?<name>${D_ID}(?:\.${D_ID})?)(?=\s*\()`,
    kind: 'method',
    body: 'brace',
    locateBody: dartConstructorBody,
    within: ['class'],
    isConstructor: true,
  },
  {
    id: 'dart-getter',
    label: 'class 內的 get xxx => …',
    languages: ['dart'],
    pattern: D_GETTER,
    kind: 'method',
    body: 'brace',
    within: ['class'],
  },
  {
    id: 'dart-setter',
    label: 'class 內的 set xxx(v) {}',
    languages: ['dart'],
    pattern: D_SETTER,
    kind: 'method',
    body: 'brace',
    within: ['class'],
  },
  {
    id: 'dart-top-getter',
    label: '頂層的 get xxx => …',
    languages: ['dart'],
    pattern: D_GETTER,
    kind: 'function',
    body: 'brace',
  },
  {
    id: 'dart-top-setter',
    label: '頂層的 set xxx(v) {}',
    languages: ['dart'],
    pattern: D_SETTER,
    kind: 'function',
    body: 'brace',
  },
  {
    id: 'dart-method',
    label: 'class 內的 xxx() {}／=> …',
    languages: ['dart'],
    pattern: D_FUNC,
    kind: 'method',
    body: 'brace',
    locateBody: dartFunctionBody,
    within: ['class'],
  },
  {
    id: 'dart-function',
    label: 'xxx() {}／=> …',
    languages: ['dart'],
    pattern: D_FUNC,
    kind: 'function',
    body: 'brace',
    locateBody: dartFunctionBody,
  },
];

export const dart: LanguageDef = {
  syntax: { dart: 'dart' },
  extensions: { '.dart': 'dart' },
  projectExtensions: ['dart'],
  rules,
};
