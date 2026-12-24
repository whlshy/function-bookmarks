import { DetectionRule } from '../types';
import { bodyBelowType, functionBody, typeBody } from './cppHeader';
import { LanguageDef } from './define';
import { OPEN_BRACE } from '../mask/common';
import { GENERIC_WITH_SHIFTS } from './fragments';
import { OBJC_CLASS_RULES, objectiveCRules } from './objectiveC';

const C_LANGS = ['c', 'cpp', 'cuda-cpp', 'objective-c', 'objective-cpp'];
const C_KW =
  'if|else|for|while|do|switch|case|default|return|sizeof|alignof|decltype|catch|try|throw|new|delete|goto|using|typedef|namespace|template|static_assert|co_return|co_await|co_yield|operator|public|private|protected|requires|noexcept|explicit|alignas|_Alignas|asm|__asm__|__attribute__|__declspec';
const UPPER = 'AB-Z';
const ID = String.raw`[A-Za-z_]\w*`;
const GTEST = '(?:TEST|TEST_F|TEST_P|TYPED_TEST|TYPED_TEST_P)';
const NOT_GTEST = String.raw`(?!${GTEST}\s*\(\s*${ID}\s*,\s*${ID}\s*\)\s*${OPEN_BRACE})`;
const SCOPE_JOIN = String.raw`::(?:\r?\n[ \t]*)?`;
const SCOPE = String.raw`(?:${ID}(?:${GENERIC_WITH_SHIFTS})?${SCOPE_JOIN})*`;
const NOT_KEYWORD = String.raw`(?!(?:${C_KW})\b)`;
const TYPE = String.raw`${NOT_KEYWORD}(?:(?<![\w>])::)?${SCOPE}(?!operator\b)${ID}(?:${GENERIC_WITH_SHIFTS})?`;
const IN_PARENS = String.raw`\((?:[^()\n]|\((?:[^()\n]|\([^()\n]*\))*\))*\)`;
const ATTRIBUTE = String.raw`(?:\[\[[^\]]{0,400}\]\]|(?:__attribute__|__declspec|alignas|_Alignas|decltype|explicit|[${UPPER}][${UPPER}0-9_]*)[ \t]*${IN_PARENS})`;
const LINKAGE = String.raw`(?:extern[ \t]*"[^"\n]*"[ \t]*)?(?:template[ \t]*<[^\n]*>[ \t]*|>[ \t]*)?`;
const MACRO_LINE = String.raw`(?:[${UPPER}][${UPPER}0-9]*_[${UPPER}0-9_]*|${ATTRIBUTE})[ \t]*\r?\n`;
const BEFORE_NAME = String.raw`(?:(?:${ATTRIBUTE}|${TYPE}(?!\w))[ \t*&]*)+(?:\r?\n[ \t]*[*&]*[ \t]*)?`;
const OPERATOR = String.raw`operator(?:[ \t]*(?:\([ \t]*\)|\[[ \t]*\]|""[ \t]*${ID}|[-+*/%^&|~!=<>,]+)|[ \t]+(?:new|delete|co_await)\b(?:[ \t]*\[[ \t]*\])?)`;
const NAME = String.raw`${SCOPE}(?:${OPERATOR}|~?${NOT_KEYWORD}${ID})`;
const PARAMETERS = String.raw`(?:${GENERIC_WITH_SHIFTS})?\s*\(`;
const NOT_AFTER_TAG = String.raw`(?<!\b(?:struct|class|union|enum)[ \t]{1,200})`;
const C_FUNCTION = String.raw`^[ \t]*${LINKAGE}(?!${MACRO_LINE})${BEFORE_NAME}${NOT_AFTER_TAG}${NOT_GTEST}(?<name>${NAME})${PARAMETERS}`;
const IN_PARENTHESES = String.raw`^(?=[^\n;{}=()]*\([\w:~ \t]+\)\s*\()[ \t]*${LINKAGE}${BEFORE_NAME}\((?<name>${NAME})\)\s*\(`;
const AFTER_DECLTYPE = String.raw`^[^\n;{}]*\)\)[ \t]+${BEFORE_NAME}(?<name>${NAME})${PARAMETERS}`;
const AFTER_BRACE = String.raw`^[ \t]*\}[ \t]*[*&]*(?<name>${NAME})${PARAMETERS}`;
const TYPE_ABOVE = String.raw`^(?<=[\w>)*&\]]\s{0,300})[ \t]*[*&]*${NOT_GTEST}(?<name>${NAME})${PARAMETERS}`;
const MODIFIERS = String.raw`(?:(?:${ATTRIBUTE}|explicit|inline|constexpr|consteval|virtual|static|friend|[${UPPER}][${UPPER}0-9_]*)[ \t]+)*`;
const TYPE_MODIFIERS = String.raw`(?:(?:static|const|typedef|friend|extern)[ \t]+)*`;
const TYPE_ATTRIBUTES = String.raw`(?:${ATTRIBUTE}[ \t]*|[${UPPER}][${UPPER}0-9_]*[ \t]+(?!(?:final|sealed|abstract)\b)(?=[A-Za-z_]))*`;

const UNUSUAL_FUNCTIONS: DetectionRule[] = [
  { id: 'cpp-parenthesized', label: 'type (xxx)() {}（名稱加括號）', pattern: IN_PARENTHESES },
  { id: 'cpp-after-decltype', label: '…)) xxx() {}（跨行的回傳型別後面）', pattern: AFTER_DECLTYPE },
  { id: 'cpp-after-type', label: '} xxx() {}（回傳型別是 struct／enum {…}）', pattern: AFTER_BRACE },
].map((rule) => ({ ...rule, languages: C_LANGS, kind: 'function', body: 'brace', locateBody: functionBody }));

const rules: DetectionRule[] = [
  ...objectiveCRules(C_LANGS),
  {
    id: 'cpp-namespace',
    label: 'namespace xxx {}',
    languages: C_LANGS,
    pattern: String.raw`^[ \t]*(?:inline[ \t]+)?namespace[ \t]+(?:${ATTRIBUTE}[ \t]*)?(?<name>(?:inline[ \t]+)?${ID}(?:::(?:inline[ \t]+)?${ID})*)(?=[^;{}]*${OPEN_BRACE})`,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'cpp-class',
    label: 'class／struct／union xxx {}',
    languages: C_LANGS,
    pattern: String.raw`^(?:[^\n;{}]*>)?[ \t]*${TYPE_MODIFIERS}(?:class|struct|union)[ \t]+${TYPE_ATTRIBUTES}(?<name>${SCOPE}${ID})`,
    kind: 'class',
    body: 'brace',
    locateBody: typeBody,
  },
  {
    id: 'cpp-enum',
    label: 'enum (class) xxx {}',
    languages: C_LANGS,
    pattern: String.raw`^[ \t]*${TYPE_MODIFIERS}enum(?:[ \t]+(?:class|struct))?[ \t]+${TYPE_ATTRIBUTES}(?<name>${SCOPE}${ID})`,
    kind: 'class',
    body: 'brace',
    locateBody: typeBody,
  },
  {
    id: 'cpp-method',
    label: 'class 內的 type xxx() {}',
    languages: C_LANGS,
    pattern: C_FUNCTION,
    kind: 'method',
    body: 'brace',
    locateBody: functionBody,
    within: ['class'],
    notDirectlyIn: OBJC_CLASS_RULES,
  },
  {
    id: 'cpp-ctor',
    label: 'class 內的建構子 Xxx() {}',
    languages: C_LANGS,
    pattern: String.raw`^[ \t]*${LINKAGE}${MODIFIERS}(?<name>~?${NOT_KEYWORD}${ID})\s*\(`,
    kind: 'method',
    body: 'brace',
    locateBody: functionBody,
    within: ['class'],
    notDirectlyIn: OBJC_CLASS_RULES,
    isConstructor: true,
  },
  {
    id: 'cpp-function',
    label: 'type xxx() {}、type Class::xxx() {}',
    languages: C_LANGS,
    pattern: C_FUNCTION,
    kind: 'function',
    body: 'brace',
    locateBody: functionBody,
  },
  ...UNUSUAL_FUNCTIONS.map((rule): DetectionRule => ({
    ...rule,
    id: rule.id.replace('cpp-', 'cpp-method-'),
    label: `class 內的 ${rule.label}`,
    kind: 'method',
    within: ['class'],
    notDirectlyIn: OBJC_CLASS_RULES,
  })),
  ...UNUSUAL_FUNCTIONS,
  {
    id: 'cpp-method-type-above',
    label: 'class 內的 xxx() {}（回傳型別在上一行）',
    languages: C_LANGS,
    pattern: TYPE_ABOVE,
    kind: 'method',
    body: 'brace',
    locateBody: bodyBelowType,
    within: ['class'],
    notDirectlyIn: OBJC_CLASS_RULES,
  },
  {
    id: 'cpp-type-above',
    label: 'xxx() {}（回傳型別在上一行）',
    languages: C_LANGS,
    pattern: TYPE_ABOVE,
    kind: 'function',
    body: 'brace',
    locateBody: bodyBelowType,
  },
  {
    id: 'cpp-conversion',
    label: 'operator type() {}（轉換運算子）',
    languages: C_LANGS,
    pattern: String.raw`^[ \t]*${LINKAGE}${MODIFIERS}(?<name>${SCOPE}operator[ \t]+(?:const[ \t]+)?${TYPE}(?:[ \t]+${TYPE})*(?:[ \t]*[*&]+)*)\s*\(`,
    kind: 'method',
    body: 'brace',
    locateBody: functionBody,
  },
  {
    id: 'cpp-qualified',
    label: 'Class::Class() {}（類別外的建構子、解構子）',
    languages: C_LANGS,
    pattern: String.raw`^[ \t]*${LINKAGE}${MODIFIERS}(?<name>(?:${ID}(?:${GENERIC_WITH_SHIFTS})?${SCOPE_JOIN})+~?${ID})\s*\(`,
    kind: 'method',
    body: 'brace',
    locateBody: functionBody,
  },
  {
    id: 'cpp-gtest',
    label: 'GoogleTest 的 TEST(套件, 名稱) {}',
    languages: C_LANGS,
    pattern: String.raw`^[ \t]*(?:[${UPPER}][${UPPER}0-9_]*[ \t]+)?${GTEST}\s*\(\s*(?<suite>${ID})\s*,\s*(?<name>${ID})\s*\)(?=\s*${OPEN_BRACE})`,
    nameTemplate: '${suite}.${name}',
    kind: 'block',
    body: 'brace',
  },
];

export const cCpp: LanguageDef = {
  syntax: { c: 'cpp', cpp: 'cpp', 'cuda-cpp': 'cpp', 'objective-c': 'cpp', 'objective-cpp': 'cpp' },
  extensions: { '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.cc': 'cpp', '.cxx': 'cpp', '.c++': 'cpp', '.hpp': 'cpp', '.hh': 'cpp', '.hxx': 'cpp', '.ipp': 'cpp', '.inl': 'cpp', '.cu': 'cuda-cpp', '.cuh': 'cuda-cpp', '.m': 'objective-c', '.mm': 'objective-cpp' },
  projectExtensions: ['c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'cu', 'cuh', 'm', 'mm'],
  rules,
};
