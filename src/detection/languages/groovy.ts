import { DetectionRule } from '../types';
import { LanguageDef } from './define';
import { ANNOTATIONS, GENERIC, J_KW, PARAMS } from './fragments';

const MOD_WORD = 'public|protected|private|static|abstract|final|synchronized|native|strictfp|transient|volatile|sealed|non-sealed|default';
const GROOVY_MOD = String.raw`(?:(?:${MOD_WORD})[ \t]+)*`;
const GROOVY_DEF_OR_MOD = String.raw`(?:(?:${MOD_WORD}|def)[ \t]+)+(?:<[^>\n]*>[ \t]*)?(?:def[ \t]+)?`;
const GROOVY_KW = `${J_KW}|in|as|class|interface|trait|enum|extends|implements|def|void`;
const GROOVY_TYPE = String.raw`(?:(?:void|boolean|byte|short|int|long|float|double|char)|(?:[A-Za-z_]\w*\.)*[A-Z]\w*(?:${GENERIC})?)(?:\[[, ]*\])*`;
const THROWS = String.raw`(?:[ \t]+throws[ \t]+[A-Za-z_][\w.]*(?:[ \t]*,[ \t]*[A-Za-z_][\w.]*)*)?`;

const DEF_OR_MOD_FN = String.raw`^[ \t]*${ANNOTATIONS}${GROOVY_DEF_OR_MOD}(?!(?:${GROOVY_KW})\b)(?<name>[A-Za-z_]\w*)[ \t]*${PARAMS}${THROWS}(?=[ \t]*\{)`;
const TYPED_FN = String.raw`^[ \t]*${ANNOTATIONS}${GROOVY_MOD}(?:<[^>\n]*>[ \t]*)?${GROOVY_TYPE}[ \t]+(?!(?:${GROOVY_KW})\b)(?<name>[A-Za-z_]\w*)[ \t]*${PARAMS}${THROWS}(?=[ \t]*\{)`;
const NOT_INSIDE_BODIES = ['groovy-fn-typed'];

const rules: DetectionRule[] = [
  {
    id: 'groovy-type',
    label: 'class／interface／trait／enum／@interface Xxx',
    languages: ['groovy'],
    pattern: String.raw`^[ \t]*${ANNOTATIONS}${GROOVY_MOD}(?:class|interface|trait|enum|@interface)[ \t]+(?<name>[A-Za-z_]\w*)`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'groovy-method-def',
    label: 'class 內的 def／修飾字 xxx() {}',
    languages: ['groovy'],
    pattern: DEF_OR_MOD_FN,
    kind: 'method',
    body: 'brace',
    hideChildren: NOT_INSIDE_BODIES,
    within: ['class'],
  },
  {
    id: 'groovy-method-typed',
    label: 'class 內的 Type xxx() {}',
    languages: ['groovy'],
    pattern: TYPED_FN,
    kind: 'method',
    body: 'brace',
    hideChildren: NOT_INSIDE_BODIES,
    within: ['class'],
  },
  {
    id: 'groovy-ctor',
    label: 'class 內的建構子 Xxx() {}',
    languages: ['groovy'],
    pattern: String.raw`^[ \t]*${ANNOTATIONS}(?:(?:public|protected|private)[ \t]+)?(?<name>[A-Za-z_]\w*)[ \t]*${PARAMS}${THROWS}(?=[ \t]*\{)`,
    kind: 'method',
    body: 'brace',
    hideChildren: NOT_INSIDE_BODIES,
    within: ['class'],
    isConstructor: true,
  },
  {
    id: 'groovy-fn-def',
    label: 'def／修飾字 xxx() {}',
    languages: ['groovy'],
    pattern: DEF_OR_MOD_FN,
    kind: 'function',
    body: 'brace',
    hideChildren: NOT_INSIDE_BODIES,
  },
  {
    id: 'groovy-fn-typed',
    label: 'Type xxx() {}',
    languages: ['groovy'],
    pattern: TYPED_FN,
    kind: 'function',
    body: 'brace',
    hideChildren: NOT_INSIDE_BODIES,
  },
  {
    id: 'groovy-closure',
    label: 'def／Closure xxx = {}',
    languages: ['groovy'],
    pattern: String.raw`^[ \t]*${ANNOTATIONS}${GROOVY_MOD}(?:def|Closure(?:${GENERIC})?)[ \t]+(?!(?:${GROOVY_KW})\b)(?<name>[A-Za-z_]\w*)[ \t]*=[ \t]*(?=\{)`,
    kind: 'function',
    body: 'brace',
    hideChildren: NOT_INSIDE_BODIES,
  },
  {
    id: 'groovy-stage',
    label: "Jenkinsfile 的 stage('…') {}",
    languages: ['groovy'],
    pattern: String.raw`^[ \t]*stage[ \t]*\([ \t]*(?<q>['"])(?<name>(?:\\[^\r\n]|(?!\k<q>)[^\\\r\n])+)\k<q>[ \t]*\)(?=[ \t]*\{)`,
    matchRaw: true,
    kind: 'block',
    body: 'brace',
    hideChildren: NOT_INSIDE_BODIES,
  },
];

export const groovy: LanguageDef = {
  syntax: { groovy: 'groovy' },
  extensions: { '.groovy': 'groovy', '.gvy': 'groovy', '.gradle': 'groovy', '.jenkinsfile': 'groovy', '.nf': 'groovy' },
  filenames: { Jenkinsfile: 'groovy' },
  filenamePatterns: { 'Jenkinsfile*': 'groovy' },
  projectExtensions: ['groovy', 'gvy', 'gradle', 'jenkinsfile', 'nf'],
  projectFilenames: ['Jenkinsfile*'],
  rules,
};
