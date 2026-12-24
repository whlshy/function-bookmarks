import { bodyAfterParameters } from '../bodyBrace';
import { DetectionRule } from '../types';
import { LanguageDef } from './define';
import { AFTER_TYPE, ANNOTATIONS, DECLARATION_WORDS, GENERIC_WITH_CALLS, J_KW, NAME_BELOW } from './fragments';

const JAVA_MOD = String.raw`(?:(?:public|protected|private|static|abstract|final|sealed|non-sealed|strictfp|synchronized|native|default|transient)[ \t]+)*`;
const JAVA_DECLARATION = 'class|interface|enum|record|public|protected|private|static|abstract|final|default|native|transient|volatile|strictfp|const';
const JAVA_ID = String.raw`[A-Za-z_$][\w$]*`;
const JAVA_NAMED = String.raw`${JAVA_ID}(?:${GENERIC_WITH_CALLS})?`;
const JAVA_TYPE = String.raw`${JAVA_NAMED}(?:\.${ANNOTATIONS}${JAVA_NAMED})*(?:[ \t]*${ANNOTATIONS}\[[ \t]*\])*`;
const NOT_CALLED = String.raw`(?!(?:${J_KW})(?![\w$]))`;

const rules: DetectionRule[] = [
  {
    id: 'java-type',
    label: 'class／interface／enum／record Xxx',
    languages: ['java'],
    pattern: String.raw`^[ \t]*${ANNOTATIONS}${JAVA_MOD}(?:class|interface|enum|record|@interface)${NAME_BELOW}(?<name>${JAVA_ID})`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'java-method',
    label: 'class 內的 Type xxx() {}',
    languages: ['java'],
    pattern: String.raw`^[ \t]*${ANNOTATIONS}${JAVA_MOD}(?:${GENERIC_WITH_CALLS}[ \t]*)?${ANNOTATIONS}(?!(?:${J_KW}|${DECLARATION_WORDS})(?![\w$]))${JAVA_TYPE}${AFTER_TYPE}${NOT_CALLED}(?<name>${JAVA_ID})\s*\(`,
    kind: 'method',
    body: 'brace',
    locateBody: bodyAfterParameters('java'),
    within: ['class'],
  },
  {
    id: 'java-ctor',
    label: 'class 內的建構子 Xxx() {}',
    languages: ['java'],
    pattern: String.raw`^[ \t]*${ANNOTATIONS}(?:(?:public|protected|private)[ \t]+)?(?:${GENERIC_WITH_CALLS}[ \t]*)?(?!(?:${J_KW}|${JAVA_DECLARATION})(?![\w$]))(?<name>${JAVA_ID})\s*(?:\(|(?=\{))`,
    kind: 'method',
    body: 'brace',
    locateBody: (source, found) => (source.masked[found.end] === '{' ? found.end : bodyAfterParameters('java')(source, found)),
    within: ['class'],
    isConstructor: true,
  },
  {
    id: 'java-type-above',
    label: 'class 內的 xxx() {}（回傳型別在上一行）',
    languages: ['java'],
    pattern: String.raw`^(?<=[\w$>\]]\s{0,300})(?<!@[\w$.]{1,200}\s{0,300})[ \t]*${NOT_CALLED}(?<name>${JAVA_ID})\s*\(`,
    kind: 'method',
    body: 'brace',
    locateBody: bodyAfterParameters('java'),
    within: ['class'],
  },
];

export const java: LanguageDef = {
  syntax: { java: 'java' },
  extensions: { '.java': 'java' },
  projectExtensions: ['java'],
  rules,
};
