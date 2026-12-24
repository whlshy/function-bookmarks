import { MaskedText } from '../maskedText';
import { BodyLocation, DetectionRule } from '../types';
import { LanguageDef } from './define';
import { ANNOTATIONS as DECORATORS } from './fragments';
import { assignedArrow, assignedFunction, declaredFunction, isClassField, methodBody, propertyFunction } from './javascriptHeader';

const JS_LANGS = ['typescript', 'typescriptreact', 'javascript', 'javascriptreact'];
const ID = '[A-Za-z_$][\\w$]*';
const NESTED = String.raw`\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)`;
const PARAMS = String.raw`\((?:[^()<]|${NESTED}|(?<=\w)<)*\)`;
const VARIABLE_TYPE = String.raw`(?::(?:[^=\n(]|=>|${NESTED})+)?`;

const WRAPPER = String.raw`(?:React\.)?(?:memo|forwardRef|useCallback|observer)[ \t]*(?:<[^>\n]*>)?\(`;
const WRAPPER_RE = new RegExp(String.raw`=(?![=>])\s*${WRAPPER}`);

function wrappedFunction({ masked, closeOf }: MaskedText, { start, end }: { start: number; end: number }): BodyLocation {
  const wrapper = WRAPPER_RE.exec(masked.slice(start, end))!;
  return { end: (closeOf(start + wrapper.index + wrapper[0].length - 1) ?? masked.length - 1) + 1 };
}

const str = (q: string, g: string) => String.raw`(?<${q}>['"\x60])(?<${g}>[^'"\x60\n]+)\k<${q}>`;
const JQ = String.raw`(?<![\w$.])(?:\$|jQuery)\(\s*(?:${str('q', 'sel')}|(?<obj>this|document|window|[A-Za-z_$][\w$]*))\s*\)`;
const CHAIN = String.raw`(?:\s*\.\s*[A-Za-z_$][\w$]*\([^()\n]*\))*`;
const HANDLER = String.raw`(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)`;
const TARGET = String.raw`(?<![\w$.])(?<target>(?:[A-Za-z_$][\w$]*(?:\([^()\n]*\))?\s*\.\s*)*?[A-Za-z_$][\w$]*(?:\([^()\n]*\))?)`;
const URL = String.raw`(?:${str('q', 'url')}|(?<urlVar>[A-Za-z_$][\w$.]*))`;
const IN_OBJECT = String.raw`\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*?`;
const optional = (lookahead: string) => `(?:(?=${lookahead})|)`;
const CALLBACK_RULES = ['ts-object-fn', 'ts-method', 'ts-function-expr'];
const JQ_EVENTS =
  'click|dblclick|change|submit|keyup|keydown|keypress|focus|focusin|focusout|blur|input|hover|mouseenter|mouseleave|mouseover|mouseout|scroll|resize|select';
const rules: DetectionRule[] = [
  {
    id: 'ts-class',
    label: 'class',
    languages: JS_LANGS,
    pattern: `^[ \\t]*${DECORATORS}(?:export[ \\t]+)?(?:default[ \\t]+)?${DECORATORS}(?:declare[ \\t]+)?(?:abstract[ \\t]+)?class[ \\t]+(?<name>${ID})`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'ts-function',
    label: 'function xxx() {}',
    languages: JS_LANGS,
    pattern: `^[ \\t]*(?:(?:case\\b[^:\\n]*|${ID})[ \\t]*:[ \\t]*)?(?:export[ \\t]+)?(?:default[ \\t]+)?(?:declare[ \\t]+)?(?:async[ \\t]+)?function\\b\\s*(?:\\*\\s*)?(?<name>${ID})(?=\\s*[<(])`,
    kind: 'function',
    body: 'brace',
    locateBody: declaredFunction,
  },
  {
    id: 'ts-arrow',
    label: 'const xxx = () => {}',
    languages: JS_LANGS,
    pattern: String.raw`^[ \t]*(?:export[ \t]+)?(?:const|let|var)[ \t]+(?<name>${ID})(?=[ \t]*[!:=])`,
    kind: 'function',
    body: 'brace',
    locateBody: assignedArrow,
  },
  {
    id: 'ts-function-expr',
    label: 'const xxx = function () {}',
    languages: JS_LANGS,
    pattern: String.raw`^[ \t]*(?:export[ \t]+)?(?:const|let|var)[ \t]+(?<name>${ID})(?=[ \t]*[!:=])`,
    kind: 'function',
    body: 'brace',
    locateBody: assignedFunction,
  },
  {
    id: 'ts-wrapped',
    label: 'const Xxx = memo(() => {})／forwardRef／useCallback',
    languages: JS_LANGS,
    pattern: String.raw`^[ \t]*(?:export[ \t]+)?(?:const|let|var)[ \t]+(?<name>${ID})[ \t]*${VARIABLE_TYPE}=[ \t]*(?:${WRAPPER}\s*)+(?:async[ \t]+)?(?:function\b[^(\n]*${PARAMS}|${PARAMS}[ \t]*(?::[^=\n]+?)?=>|${ID}[ \t]*=>)`,
    kind: 'function',
    body: 'call',
    locateBody: wrappedFunction,
  },
  {
    id: 'ts-class-arrow',
    label: 'class 內的 xxx = () => {}',
    languages: JS_LANGS,
    pattern: String.raw`^[ \t]*${DECORATORS}(?:(?:public|private|protected|static|readonly|override|accessor|declare)[ \t]+)*(?<name>#?${ID})(?=[ \t]*[?!:=])`,
    kind: 'method',
    body: 'brace',
    locateBody: (source, found) => (isClassField(source, found.start) ? (assignedArrow(source, found) ?? assignedFunction(source, found)) : undefined),
    within: ['class'],
  },
  {
    id: 'ts-method',
    label: 'xxx() {}',
    languages: JS_LANGS,
    pattern: String.raw`^[ \t]*${DECORATORS}(?:(?:public|private|protected|static|readonly|override|abstract|async|get|set)[ \t]+)*(?:\*[ \t]*)?(?!(?:\$|jQuery)[ \t]*\()(?<name>#?${ID})[ \t]*(?=[(<])`,
    kind: 'method',
    body: 'brace',
    locateBody: methodBody,
  },
  {
    id: 'ts-object-fn',
    label: 'xxx: () => {}',
    languages: JS_LANGS,
    pattern: String.raw`^[ \t]*(?<name>${ID})(?=[ \t]*:)`,
    kind: 'function',
    body: 'brace',
    locateBody: propertyFunction,
  },

  {
    id: 'js-jquery-event',
    label: "$('#id').on('click', function () {})",
    languages: JS_LANGS,
    pattern: String.raw`${JQ}${CHAIN}\s*\.\s*(?:on|one|bind|delegate|live)\(\s*${str('q2', 'event')}\s*,\s*(?:${str('q3', 'child')}\s*,\s*)?(?:[A-Za-z_$][\w$]*\s*,\s*)?${HANDLER}`,
    nameTemplate: '${sel}${obj} ${event} ${child}',
    matchRaw: true,
    kind: 'event',
    body: 'call',
  },
  {
    id: 'js-jquery-shorthand',
    label: "$('#id').click(function () {})",
    languages: JS_LANGS,
    pattern: String.raw`${JQ}${CHAIN}\s*\.\s*(?<event>${JQ_EVENTS})\(\s*${HANDLER}`,
    nameTemplate: '${sel}${obj} ${event}',
    matchRaw: true,
    kind: 'event',
    body: 'call',
  },
  {
    id: 'js-ready',
    label: '$(document).ready(function () {}) / $(function () {})',
    languages: JS_LANGS,
    pattern: String.raw`(?<![\w$.])(?:\$|jQuery)\(\s*(?:document\s*\)\s*\.\s*ready\(\s*${HANDLER}|(?:async\s+)?(?:function\b|\(\s*\)\s*=>))`,
    nameTemplate: 'document ready',
    matchRaw: true,
    kind: 'event',
    body: 'call',
  },
  {
    id: 'js-add-listener',
    label: "el.addEventListener('click', function () {})",
    languages: JS_LANGS,
    pattern: String.raw`${TARGET}\s*\.\s*addEventListener\(\s*${str('q', 'event')}\s*,\s*${HANDLER}`,
    nameTemplate: '${target} ${event}',
    matchRaw: true,
    kind: 'event',
    body: 'call',
  },
  {
    id: 'js-on-prop',
    label: 'el.onclick = function () {}',
    languages: JS_LANGS,
    pattern: String.raw`${TARGET}\s*\.\s*on(?<event>[a-z]+)\s*=\s*${HANDLER}`,
    nameTemplate: '${target} ${event}',
    matchRaw: true,
    kind: 'event',
    body: 'brace',
  },

  {
    id: 'js-ajax',
    label: "$.ajax({ url: '/x', type: 'GET' })",
    languages: JS_LANGS,
    pattern: String.raw`(?<![\w$.])(?:\$|jQuery)\.ajax\(\s*${optional(String.raw`${IN_OBJECT}\burl\s*:\s*${URL}`)}${optional(String.raw`${IN_OBJECT}\b(?:type|method)\s*:\s*${str('q2', 'type')}`)}`,
    nameTemplate: '${type:upper|AJAX} ${url}${urlVar}',
    matchRaw: true,
    hideChildren: CALLBACK_RULES,
    kind: 'request',
    body: 'call',
  },
  {
    id: 'js-ajax-short',
    label: "$.get('/x', …) / $.post / $.getJSON",
    languages: JS_LANGS,
    pattern: String.raw`(?<![\w$.])(?:\$|jQuery)\.(?<method>get|post|getJSON|getScript)\(\s*${URL}`,
    nameTemplate: '${method:upper} ${url}${urlVar}',
    matchRaw: true,
    hideChildren: CALLBACK_RULES,
    kind: 'request',
    body: 'call',
  },
  {
    id: 'js-fetch',
    label: "fetch('/x', { method: 'POST' })",
    languages: JS_LANGS,
    pattern: String.raw`(?<![\w$.])fetch\(\s*${URL}${optional(String.raw`[^;]*?\bmethod\s*:\s*${str('q2', 'method')}`)}`,
    nameTemplate: '${method:upper|GET} ${url}${urlVar}',
    matchRaw: true,
    hideChildren: CALLBACK_RULES,
    kind: 'request',
    body: 'call',
  },
  {
    id: 'js-axios',
    label: "axios.get('/x')",
    languages: JS_LANGS,
    pattern: String.raw`(?<![\w$.])axios\.(?<method>get|post|put|patch|delete|head|options)\(\s*${URL}`,
    nameTemplate: '${method:upper} ${url}${urlVar}',
    matchRaw: true,
    hideChildren: CALLBACK_RULES,
    kind: 'request',
    body: 'call',
  },
];

export const javascript: LanguageDef = {
  syntax: { typescript: 'c', typescriptreact: 'jsx', javascript: 'jsx', javascriptreact: 'jsx' },
  extensions: { '.ts': 'typescript', '.mts': 'typescript', '.cts': 'typescript', '.tsx': 'typescriptreact', '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascriptreact' },
  projectExtensions: ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs'],
  rules,
};
