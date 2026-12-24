import { findBodyBrace } from '../bodyBrace';
import { MaskedText } from '../maskedText';
import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const RS_TEXT = String.raw`(?:->|=>|\{[^{}]*\}|\[(?:[^[\]]|\[[^[\]]*\])*\]|[^;{}<>=[\]-]|[=-](?!>)){0,1000}`;
const RS_GENERIC = String.raw`<${RS_TEXT}(?:<${RS_TEXT}(?:<${RS_TEXT}(?:<${RS_TEXT}>${RS_TEXT})*>${RS_TEXT})*>${RS_TEXT})*>`;
const RS_ID = String.raw`(?:r#)?[A-Za-z_]\w*`;
const RS_SCOPE = String.raw`(?:::)?(?:${RS_ID}(?:${RS_GENERIC})?::)*`;
const RS_ATTRIBUTES = String.raw`(?:#\[(?:[^[\]]|\[[^[\]]*\]){0,400}\][ \t]*)*`;
const RS_VIS = String.raw`${RS_ATTRIBUTES}(?:pub(?:\([^)\n]*\))?[ \t]+)?`;
const RUST_FN = String.raw`^[ \t]*${RS_VIS}(?:(?:default|const|async|unsafe|safe|extern(?:[ \t]+"[^"\n]*")?)[ \t]+)*fn[ \t]+(?<name>${RS_ID})`;
const RUST_IMPL = String.raw`^[ \t]*${RS_ATTRIBUTES}(?:(?:unsafe|default)[ \t]+)*impl\b\s*(?:${RS_GENERIC}|(?!<))\s*(?:const\s+)?`;
const RS_BODY_NEXT = String.raw`(?=\s*(?:\{|\bwhere\b))`;
const RS_NEXT_DECLARATION = String.raw`\n\s*(?:pub\b|impl\b|(?:unsafe\s+)?fn\s+\w|(?:struct|enum|trait|mod|use|const|static|type)\s+\w)`;
const RS_TARGET = String.raw`(?:(?!(?:dyn|fn|unsafe|extern|for)\b)(?<name>${RS_SCOPE}${RS_ID})(?:${RS_GENERIC})?${RS_BODY_NEXT}|(?<otherName>(?:(?!\bfor\s|${RS_NEXT_DECLARATION})[^{}$]){1,500}?)${RS_BODY_NEXT})`;

const MAX_LOOK_BACK = 300;

function notReturnType({ masked }: MaskedText, { start, end }: { start: number; end: number }): number | undefined {
  const before = masked.slice(Math.max(0, start - MAX_LOOK_BACK), start).trimEnd();
  return '>,(<:=&+'.includes(before[before.length - 1] ?? ' ') ? undefined : end;
}

const rules: DetectionRule[] = [
  {
    id: 'rust-impl-trait',
    label: 'impl Trait for Type {}',
    languages: ['rust'],
    pattern: String.raw`${RUST_IMPL}(?<trait>!?${RS_SCOPE}${RS_ID}(?:${RS_GENERIC})?)\s+for\s+${RS_TARGET}`,
    nameTemplate: '${trait} for ${name}${otherName}',
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'rust-impl',
    label: 'impl Type {}',
    languages: ['rust'],
    pattern: String.raw`${RUST_IMPL}${RS_TARGET}`,
    nameTemplate: '${name}${otherName}',
    kind: 'class',
    body: 'brace',
    locateBody: notReturnType,
  },
  {
    id: 'rust-type',
    label: 'struct／enum／trait／union xxx',
    languages: ['rust'],
    pattern: String.raw`^[ \t]*${RS_VIS}(?:unsafe[ \t]+)?(?:struct|enum|trait|union)[ \t]+(?<name>${RS_ID})`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'rust-mod',
    label: 'mod xxx {}',
    languages: ['rust'],
    pattern: String.raw`^[ \t]*${RS_VIS}mod[ \t]+(?<name>${RS_ID})(?=[ \t]*\{)`,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'rust-method',
    label: 'impl／trait 內的 fn xxx() {}',
    languages: ['rust'],
    pattern: RUST_FN,
    kind: 'method',
    body: 'brace',
    locateBody: (source, { end }) => findBodyBrace(source, 'rust', end),
    within: ['class'],
  },
  {
    id: 'rust-fn',
    label: 'fn xxx() {}',
    languages: ['rust'],
    pattern: RUST_FN,
    kind: 'function',
    body: 'brace',
    locateBody: (source, { end }) => findBodyBrace(source, 'rust', end),
  },
  {
    id: 'rust-macro',
    label: 'macro_rules! xxx {}',
    languages: ['rust'],
    pattern: String.raw`^[ \t]*macro_rules![ \t]*(?<name>${RS_ID})`,
    kind: 'macro',
    body: 'brace',
  },
];

export const rust: LanguageDef = {
  syntax: { rust: 'rust' },
  extensions: { '.rs': 'rust' },
  projectExtensions: ['rs'],
  rules,
};
