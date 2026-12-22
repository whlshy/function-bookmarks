import { MaskedText } from '../maskedText';
import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const JS_LANGS = ['typescript', 'typescriptreact', 'javascript', 'javascriptreact'];
const ID = '[A-Za-z_$][\\w$]*';
const NESTED = String.raw`\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)`;
const PARAMS = String.raw`\((?:[^()<]|${NESTED}|(?<=\w)<)*\)`;
const GENERIC = String.raw`<(?:[^<>\n]|=>|<(?:[^<>\n]|=>|<(?:[^<>\n]|<[^<>\n]*>)*>)*>)*>`;
const DECORATORS = String.raw`(?:@[A-Za-z_$][\w$.]*(?:\([^()\n]*\))?[ \t]+)*`;
const VARIABLE_TYPE = String.raw`(?::(?:[^=\n(]|=>|${NESTED})+)?`;
const KEYWORDS = 'if|for|while|switch|catch|function|return|with|else|do|try|new|typeof|await|yield|super|this';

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
const BODY_RE = /[ \t]*(?::(?:[^{;\n]|[<|&,][ \t\r]*\n|\n[ \t]*(?=[>|&]))+)?\{/y;

const MAX_TYPE_PARAMETERS = 2000;

function afterTypeParameters({ masked, closeOf }: MaskedText, from: number): number {
  let depth = 0;
  for (let i = from; i < Math.min(masked.length, from + MAX_TYPE_PARAMETERS); i++) {
    const ch = masked[i];
    if (ch === '<') {
      depth++;
    } else if (ch === '>' && masked[i - 1] !== '=') {
      depth--;
    } else if (ch === ';' || ch === ')' || ch === '}') {
      break;
    } else if (depth === 0 && ch.trim()) {
      return i;
    } else if ('([{'.includes(ch)) {
      i = closeOf(i) ?? masked.length;
    }
  }
  return masked.length;
}

function hasBody(source: MaskedText, { end }: { end: number }): boolean {
  const { masked, closeOf } = source;
  const close = closeOf(masked[end] === '<' ? afterTypeParameters(source, end) : end);
  BODY_RE.lastIndex = (close ?? 0) + 1;
  return close !== undefined && BODY_RE.test(masked);
}

const rules: DetectionRule[] = [
  {
    id: 'ts-class',
    label: 'class',
    languages: JS_LANGS,
    pattern: `^[ \\t]*${DECORATORS}(?:export[ \\t]+)?(?:default[ \\t]+)?(?:declare[ \\t]+)?(?:abstract[ \\t]+)?class[ \\t]+(?<name>${ID})`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'ts-function',
    label: 'function xxx() {}',
    languages: JS_LANGS,
    pattern: `^[ \\t]*(?:export[ \\t]+)?(?:default[ \\t]+)?(?:declare[ \\t]+)?(?:async[ \\t]+)?function[ \\t]*\\*?[ \\t]*(?<name>${ID})(?=[ \\t]*[<(])`,
    kind: 'function',
    body: 'brace',
  },
  {
    id: 'ts-arrow',
    label: 'const xxx = () => {}',
    languages: JS_LANGS,
    pattern: `^[ \\t]*(?:export[ \\t]+)?(?:const|let|var)[ \\t]+(?<name>${ID})[ \\t]*${VARIABLE_TYPE}=[ \\t]*(?:async[ \\t]+)?(?:${GENERIC}[ \\t]*)?(?:${PARAMS}|${ID})[ \\t]*(?::[^=\\n]+?)?=>`,
    kind: 'function',
    body: 'brace',
  },
  {
    id: 'ts-function-expr',
    label: 'const xxx = function () {}',
    languages: JS_LANGS,
    pattern: `^[ \\t]*(?:export[ \\t]+)?(?:const|let|var)[ \\t]+(?<name>${ID})[ \\t]*${VARIABLE_TYPE}=[ \\t]*(?:async[ \\t]+)?function\\b`,
    kind: 'function',
    body: 'brace',
  },
  {
    id: 'ts-wrapped',
    label: 'const Xxx = memo(() => {})／forwardRef／useCallback',
    languages: JS_LANGS,
    pattern: String.raw`^[ \t]*(?:export[ \t]+)?(?:const|let|var)[ \t]+(?<name>${ID})[ \t]*${VARIABLE_TYPE}=[ \t]*(?:React\.)?(?:memo|forwardRef|useCallback|observer)[ \t]*(?:<[^>\n]*>)?\(\s*(?:async[ \t]+)?(?:function\b[^(\n]*${PARAMS}|${PARAMS}[ \t]*(?::[^=\n]+?)?=>|${ID}[ \t]*=>)`,
    kind: 'function',
    body: 'call',
  },
  {
    id: 'ts-class-arrow',
    label: 'class 內的 xxx = () => {}',
    languages: JS_LANGS,
    pattern: `^[ \\t]*${DECORATORS}(?:(?:public|private|protected|static|readonly|override)[ \\t]+)*(?<name>#?${ID})[ \\t]*${VARIABLE_TYPE}=[ \\t]*(?:async[ \\t]+)?(?:${GENERIC}[ \\t]*)?(?:${PARAMS}|${ID})[ \\t]*(?::[^=\\n]+?)?=>`,
    kind: 'method',
    body: 'brace',
    within: ['class'],
  },
  {
    id: 'ts-method',
    label: 'xxx() {}',
    languages: JS_LANGS,
    pattern: String.raw`^[ \t]*${DECORATORS}(?:(?:public|private|protected|static|readonly|override|abstract|async|get|set)[ \t]+)*(?:\*[ \t]*)?(?!(?:${KEYWORDS})\b)(?!(?:\$|jQuery)[ \t]*\()(?<name>#?${ID})[ \t]*(?=[(<])`,
    kind: 'method',
    body: 'brace',
    accepts: hasBody,
  },
  {
    id: 'ts-object-fn',
    label: 'xxx: () => {}',
    languages: JS_LANGS,
    pattern: `^[ \\t]*(?<name>${ID})[ \\t]*:[ \\t]*(?:async[ \\t]+)?(?:function\\b|(?:${PARAMS}|${ID})[ \\t]*(?::[^=\\n]+?)?=>(?=[ \\t]*\\{))`,
    kind: 'function',
    body: 'brace',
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
