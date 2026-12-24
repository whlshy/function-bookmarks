import { bodyAfterName, bodyAfterParameters, MAX_HEADER_SCAN } from '../bodyBrace';
import { sharedDepth } from '../mask/common';
import { MaskedText, openOf } from '../maskedText';
import { allLetters } from '../names';
import { DetectionRule } from '../types';
import { LanguageDef } from './define';
import { AFTER_TYPE, DECLARATION_WORDS, J_KW, NAME_BELOW } from './fragments';

const CS_ATTRS = String.raw`(?:\[(?:[^[\]]|\[[^[\]]*\]){0,400}\][ \t]*)*`;
const CS_GENERIC = String.raw`<[^;{}<>\n]*(?:<[^;{}<>\n]*(?:<[^;{}<>\n]*>[^;{}<>\n]*)*>[^;{}<>\n]*)*>`;
const CS_NAMED = String.raw`[A-Za-z_]\w*(?:${CS_GENERIC})?`;
const CS_TYPE = String.raw`(?:${CS_NAMED}(?:(?:\.|::)${CS_NAMED})*|\((?:[^()\n]|\([^()\n]*\))*\)|delegate\*[^\n<>()]*${CS_GENERIC})\??\**(?:\[[, ]*\]\??)*`;
const CS_MOD = String.raw`(?:(?:public|protected|private|internal|static|abstract|sealed|virtual|override|async|extern|unsafe|new|partial|readonly|ref|file|required|const|volatile)[ \t]+)*`;
const CS_INTERFACE = String.raw`(?:${CS_NAMED}(?:\.|::))*`;
const NOT_CALLED = String.raw`(?!(?:${J_KW})\b)`;
const CS_PARAMETERS = String.raw`(?=\s*[<(])`;
const CS_OPERATOR = String.raw`operator[ \t]*(?:checked[ \t]+)?(?:[-+*/%^&|~!=<>]+|true\b|false\b|${CS_TYPE})`;

type BodyLocator = NonNullable<DetectionRule['locateBody']>;

const TYPE_HEADER_RE = allLetters(/(?<![\w@.])(?:class|struct|interface|record|enum)\s+(?!where\b)@?[A-Za-z_]/);
const MAX_NEST = 200;
const CODE_HEADER_RE = allLetters(/(?:\)(?:\s*where(?!\w)[^]*)?|=>|(?<![\w@.])(?:get|set|init|add|remove|else|try|catch|finally|do|unsafe|checked|unchecked|switch|delegate))\s*$/);
const braceKinds = new WeakMap<MaskedText, Map<number, BraceKind>>();

type BraceKind = 'type' | 'code' | 'unknown';

function headerBefore(source: MaskedText, open: number): string {
  const { masked } = source;
  let header = '';
  let partEnd = open;
  let from = open;
  while (from > 0 && open - from < MAX_HEADER_SCAN && !'{};'.includes(masked[from - 1])) {
    const bracket = ')]'.includes(masked[from - 1]) ? openOf(source, from - 1) : undefined;
    header = bracket === undefined ? header : masked.slice(from - 1, partEnd) + header;
    partEnd = bracket === undefined ? partEnd : bracket + 1;
    from = bracket ?? from - 1;
  }
  return masked.slice(from, partEnd) + header;
}

function kindOf(source: MaskedText, open: number): BraceKind {
  const known = braceKinds.get(source) ?? new Map<number, BraceKind>();
  braceKinds.set(source, known);
  const header = known.has(open) ? '' : headerBefore(source, open);
  const kind = known.get(open) ?? (TYPE_HEADER_RE.test(header) ? 'type' : CODE_HEADER_RE.test(header) ? 'code' : 'unknown');
  known.set(open, kind);
  return kind;
}

function isInType(source: MaskedText, innermost: number | undefined): boolean {
  let open = innermost;
  for (let i = 0; open !== undefined && i < MAX_NEST; i++) {
    const kind = kindOf(source, open);
    if (kind !== 'unknown') {
      return kind === 'type';
    }
    open = braceAround(source, open);
  }
  return true;
}

function braceAround({ masked, openAround }: MaskedText, at: number): number | undefined {
  let open = openAround(at);
  while (open !== undefined && masked[open] !== '{') {
    open = openAround(open);
  }
  return open;
}

function braceSharedWith(source: MaskedText, body: number, innermost: number): number | undefined {
  const { masked, closeOf } = source;
  if (sharedDepth(masked[body]) === undefined) {
    return undefined;
  }
  let open: number | undefined = innermost;
  for (let i = 0; open !== undefined && closeOf(open) !== closeOf(body) && i < MAX_NEST; i++) {
    open = braceAround(source, open);
  }
  return open;
}

function isInUnclosed({ closeOf, openAround }: MaskedText, innermost: number): boolean {
  let open: number | undefined = innermost;
  for (let i = 0; open !== undefined && i < MAX_NEST; i++) {
    if (closeOf(open) === undefined) {
      return true;
    }
    open = openAround(open);
  }
  return false;
}

function directlyInType(locate: BodyLocator): BodyLocator {
  return (source, found) => {
    const open = braceAround(source, found.start);
    if (open === undefined || isInType(source, open) || isInUnclosed(source, open)) {
      return locate(source, found);
    }
    const body = locate(source, found);
    const sharedWith = typeof body === 'number' ? braceSharedWith(source, body, open) : undefined;
    const outer = sharedWith === undefined ? undefined : braceAround(source, sharedWith);
    return outer !== undefined && isInType(source, outer) ? body : undefined;
  };
}

const belowType: BodyLocator = (source, found) => (TYPE_HEADER_RE.test(headerBefore(source, found.start)) ? undefined : directlyInType(bodyAfterName('csharp'))(source, found));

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
    pattern: String.raw`^[ \t]*${CS_ATTRS}${CS_MOD}(?:class|struct|interface|enum|record(?:[ \t]+(?:class|struct))?)${NAME_BELOW}(?<name>[A-Za-z_]\w*)`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'cs-method',
    label: 'class 內的 Type Xxx() {}／=> …',
    languages: ['csharp'],
    pattern: String.raw`^[ \t]*${CS_ATTRS}${CS_MOD}(?!(?:${J_KW}|${DECLARATION_WORDS}|await|using|lock|foreach|fixed|checked|unchecked|operator|when)\b)${CS_TYPE}${AFTER_TYPE}${NOT_CALLED}${CS_INTERFACE}(?<name>[A-Za-z_]\w*)${CS_PARAMETERS}`,
    kind: 'method',
    body: 'brace',
    locateBody: directlyInType(bodyAfterName('csharp')),
    within: ['class'],
  },
  {
    id: 'cs-ctor',
    label: 'class 內的建構子 Xxx() {}',
    languages: ['csharp'],
    pattern: String.raw`^[ \t]*${CS_ATTRS}(?:(?:public|protected|private|internal|static|extern|unsafe)[ \t]+)*(?!(?:${J_KW}|${DECLARATION_WORDS}|ref|file|scoped|event|delegate)\b)(?<name>~?[A-Za-z_]\w*)\s*\(`,
    kind: 'method',
    body: 'brace',
    locateBody: directlyInType(bodyAfterParameters('csharp', true)),
    within: ['class'],
    isConstructor: true,
  },
  {
    id: 'cs-operator',
    label: 'class 內的 operator',
    languages: ['csharp'],
    pattern: String.raw`^[ \t]*${CS_ATTRS}${CS_MOD}(?:implicit[ \t]+|explicit[ \t]+|(?!operator\b)${CS_TYPE}[ \t]+)${CS_INTERFACE}(?<name>${CS_OPERATOR})\s*\(`,
    kind: 'method',
    body: 'brace',
    locateBody: directlyInType(bodyAfterParameters('csharp', true)),
    within: ['class'],
  },
  {
    id: 'cs-type-above',
    label: 'class 內的 Xxx() {}（回傳型別在上一行）',
    languages: ['csharp'],
    pattern: String.raw`^(?<=[\w>)?*\]]\s{0,300})[ \t]*${NOT_CALLED}${CS_INTERFACE}(?<name>[A-Za-z_]\w*)${CS_PARAMETERS}`,
    kind: 'method',
    body: 'brace',
    locateBody: belowType,
    within: ['class'],
  },
  {
    id: 'cs-after-tuple',
    label: 'class 內的 …) Xxx() {}（回傳型別是跨行的元組）',
    languages: ['csharp'],
    pattern: String.raw`^[^\n;{}()]*\)[?>[\]]*[ \t]+${CS_INTERFACE}(?<name>[A-Za-z_]\w*)${CS_PARAMETERS}`,
    kind: 'method',
    body: 'brace',
    locateBody: directlyInType(bodyAfterName('csharp')),
    within: ['class'],
  },
];

export const csharp: LanguageDef = {
  syntax: { csharp: 'csharp' },
  extensions: { '.cs': 'csharp' },
  projectExtensions: ['cs'],
  rules,
};
