import { SCALA_OPERATOR_CHAR, SCALA_WORD } from '../scalaNames';
import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const S_RESERVED = 'abstract|case|catch|class|def|do|else|extends|false|final|finally|forSome|for|if|implicit|import|lazy|match|new|null|object|override|package|private|protected|return|sealed|super|throw|trait|true|try|type|val|var|while|with|yield';
const S_PARENS = String.raw`\((?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*\)`;
const S_ANN = String.raw`(?:@(?:[A-Za-z_$][\w$.]*|\x60[^\x60\n]+\x60|(?=\())(?:\[[^\]\n]*\])?(?:${S_PARENS})*(?:[ \t]+|(?<=[)\]\x60])|(?=@)))*`;
const S_ACCESS = String.raw`(?:private|protected)(?:[ \t]*\[[^\]\n]*\]\s*|\s+)`;
const S_MOD = String.raw`(?:${S_ACCESS}|(?:final|sealed|abstract|implicit|case|lazy|override)\s+|(?:open|transparent|inline|infix|opaque|erased|tracked|into|update|consume)[ \t]+){0,12}`;
const S_NOT_OPERATOR = String.raw`(?!(?:[=:#@]|=>|\?=>|<-|<:|>:|<%)(?!${SCALA_OPERATOR_CHAR}))`;
const S_NAME = String.raw`(?!(?:${S_RESERVED})(?![\w$]))(?:${S_NOT_OPERATOR}${SCALA_OPERATOR_CHAR}+|${SCALA_WORD}|\x60[^\x60\n]+\x60)`;
const S_DEF = String.raw`^[ \t]*${S_ANN}${S_MOD}def(?:\s+|(?=\x60))(?<name>${S_NAME})`;

const rules: DetectionRule[] = [
  {
    id: 'scala-type',
    label: 'class／object／trait／enum Xxx',
    languages: ['scala'],
    pattern: String.raw`^[ \t]*${S_ANN}${S_MOD}(?:(?:class|trait|(?:package\s+)?object)\s+(?<name>${S_NAME})|enum[ \t]+(?<otherName>${S_NAME})(?=\s*(?:[\[({:@]|(?:extends|derives|private|protected)\b)))`,
    kind: 'class',
    body: 'braceOrIndent',
  },
  {
    id: 'scala-method',
    label: '型別內的 def xxx',
    languages: ['scala'],
    pattern: S_DEF,
    kind: 'method',
    body: 'braceOrIndent',
    within: ['class'],
  },
  {
    id: 'scala-def',
    label: 'def xxx',
    languages: ['scala'],
    pattern: S_DEF,
    kind: 'function',
    body: 'braceOrIndent',
  },
];

export const scala: LanguageDef = {
  syntax: { scala: 'scala' },
  extensions: { '.scala': 'scala', '.sc': 'scala' },
  projectExtensions: ['scala', 'sc'],
  rules,
};
