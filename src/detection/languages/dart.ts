import { DetectionRule } from '../types';
import { LanguageDef } from './define';
import { GENERIC, PARAMS } from './fragments';

const D_KW =
  'if|else|for|while|do|switch|case|return|new|throw|try|catch|finally|assert|await|yield|import|export|part|library|var|final|const|late|is|as|in|rethrow|super|this|with|implements|extends|on|show|hide|typedef|operator|get|set|factory|static|external|abstract|covariant|required';
const D_ID = String.raw`[A-Za-z_$][\w$]*`;
const D_TYPE = String.raw`(?!(?:${D_KW})\b)${D_ID}(?:\.${D_ID})?(?:${GENERIC})?\??`;
const D_ANN = String.raw`(?:@[A-Za-z_$][\w$.]*(?:\([^)\n]*\))?[ \t]+)*`;
const D_MOD = String.raw`(?:(?:static|external|abstract)[ \t]+)*`;
const D_BODY = String.raw`(?=[ \t]*(?:async\*?|sync\*)?[ \t\r\n]*(?:\{|=>))`;
const D_FUNC = String.raw`^[ \t]*${D_ANN}${D_MOD}${D_TYPE}[ \t]+(?!(?:${D_KW})\b)(?<name>${D_ID})[ \t]*(?:${GENERIC})?${PARAMS}${D_BODY}`;

const rules: DetectionRule[] = [
  {
    id: 'dart-type',
    label: 'class／mixin／enum／extension Xxx',
    languages: ['dart'],
    pattern: String.raw`^[ \t]*${D_ANN}(?:(?:abstract|base|final|interface|sealed|mixin)[ \t]+)*(?:class|mixin|enum|extension(?:[ \t]+type)?)[ \t]+(?!on\b)(?<name>${D_ID})`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'dart-ctor',
    label: 'class 內的建構子 Xxx()／Xxx.named()／factory Xxx()',
    languages: ['dart'],
    pattern: String.raw`^[ \t]*${D_ANN}(?:(?:const|factory|external)[ \t]+)*(?<name>${D_ID}(?:\.${D_ID})?)[ \t]*${PARAMS}(?=[ \t\r\n]*(?:async[ \t]*)?(?::[^;{]*?)?(?:\{|=>|;|=))`,
    kind: 'method',
    body: 'brace',
    within: ['class'],
    isConstructor: true,
  },
  {
    id: 'dart-getter',
    label: 'get xxx => …',
    languages: ['dart'],
    pattern: String.raw`^[ \t]*${D_ANN}${D_MOD}(?:${D_TYPE}[ \t]+)?get[ \t]+(?<name>${D_ID})${D_BODY}`,
    kind: 'method',
    body: 'brace',
  },
  {
    id: 'dart-setter',
    label: 'set xxx(v) {}',
    languages: ['dart'],
    pattern: String.raw`^[ \t]*${D_ANN}${D_MOD}(?:${D_TYPE}[ \t]+)?set[ \t]+(?<name>${D_ID})[ \t]*${PARAMS}${D_BODY}`,
    kind: 'method',
    body: 'brace',
  },
  {
    id: 'dart-method',
    label: 'class 內的 Type xxx() {}／=> …',
    languages: ['dart'],
    pattern: D_FUNC,
    kind: 'method',
    body: 'brace',
    within: ['class'],
  },
  {
    id: 'dart-function',
    label: 'Type xxx() {}／=> …',
    languages: ['dart'],
    pattern: D_FUNC,
    kind: 'function',
    body: 'brace',
  },
];

export const dart: LanguageDef = {
  syntax: { dart: 'dart' },
  extensions: { '.dart': 'dart' },
  projectExtensions: ['dart'],
  rules,
};
