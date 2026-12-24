import { DetectionRule } from '../types';
import { LanguageDef } from './define';
import { OPEN_BRACE } from '../mask/common';
import { AFTER_TYPE, HAS_BODY } from './fragments';

const SHADER_CORE = ['hlsl', 'glsl'];
const SHADER_ATTR = String.raw`(?:\[[^\]\n]*\][ \t]*)*`;
const SHADER_KW =
  'if|else|for|while|do|switch|case|default|return|discard|break|continue|struct|class|interface|cbuffer|tbuffer|technique|technique10|technique11|pass|namespace|typedef|layout';
const SHADER_TYPE = String.raw`[A-Za-z_]\w*(?:<[^>\n]*>)?`;
const SHADER_FN = String.raw`^[ \t]*${SHADER_ATTR}(?!(?:${SHADER_KW})\b)(?:${SHADER_TYPE}[ \t]+)*${SHADER_TYPE}${AFTER_TYPE}(?!(?:${SHADER_KW})\b)(?<name>(?:[A-Za-z_]\w*::)?[A-Za-z_]\w*)[ \t]*\(${HAS_BODY}`;
const GLSL_QUAL =
  'readonly|writeonly|coherent|volatile|restrict|flat|smooth|noperspective|centroid|sample|patch|shared';

const rules: DetectionRule[] = [
  {
    id: 'shader-struct',
    label: 'struct／class／interface Xxx {}',
    languages: SHADER_CORE,
    pattern: String.raw`^[ \t]*(?:struct|class|interface)[ \t]+(?<name>[A-Za-z_]\w*)(?=[ \t]*(?::[^{;()=]*)?\s*${OPEN_BRACE})`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'hlsl-buffer',
    label: 'cbuffer／tbuffer Xxx {}',
    languages: ['hlsl'],
    pattern: String.raw`^[ \t]*(?:cbuffer|tbuffer)[ \t]+(?<name>[A-Za-z_]\w*)(?=[ \t]*(?::[^{;=]*)?\s*${OPEN_BRACE})`,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'glsl-block',
    label: 'uniform／buffer／in／out 介面區塊 {}',
    languages: ['glsl'],
    pattern: String.raw`^[ \t]*(?:layout[ \t]*\([^)\n]*\)[ \t]+)?(?:(?:${GLSL_QUAL})[ \t]+)*(?:uniform|buffer|in|out)[ \t]+(?<name>[A-Za-z_]\w*)(?=[ \t\r\n]*${OPEN_BRACE})`,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'shader-method',
    label: 'class 內的 type xxx() {}',
    languages: SHADER_CORE,
    pattern: SHADER_FN,
    kind: 'method',
    body: 'brace',
    within: ['class'],
  },
  {
    id: 'shader-function',
    label: 'type xxx() {}',
    languages: SHADER_CORE,
    pattern: SHADER_FN,
    kind: 'function',
    body: 'brace',
  },
  {
    id: 'shaderlab-cg',
    label: 'CGPROGRAM／CGINCLUDE 內的 HLSL',
    languages: ['shaderlab'],
    pattern: String.raw`^[ \t]*(?:CGPROGRAM|CGINCLUDE)\b`,
    end: String.raw`^[ \t]*ENDCG\b`,
    kind: 'block',
    body: 'embedded',
    embeddedLanguage: 'hlsl',
  },
  {
    id: 'shaderlab-hlsl',
    label: 'HLSLPROGRAM／HLSLINCLUDE 內的 HLSL',
    languages: ['shaderlab'],
    pattern: String.raw`^[ \t]*(?:HLSLPROGRAM|HLSLINCLUDE)\b`,
    end: String.raw`^[ \t]*ENDHLSL\b`,
    kind: 'block',
    body: 'embedded',
    embeddedLanguage: 'hlsl',
  },
  {
    id: 'shaderlab-glsl',
    label: 'GLSLPROGRAM／GLSLINCLUDE 內的 GLSL',
    languages: ['shaderlab'],
    pattern: String.raw`^[ \t]*(?:GLSLPROGRAM|GLSLINCLUDE)\b`,
    end: String.raw`^[ \t]*ENDGLSL\b`,
    kind: 'block',
    body: 'embedded',
    embeddedLanguage: 'glsl',
  },
  {
    id: 'shaderlab-shader',
    label: 'Shader "Name" {}',
    languages: ['shaderlab'],
    pattern: String.raw`^[ \t]*Shader[ \t]+"(?<name>[^"\r\n]+)"(?=[ \t\r\n]*\{)`,
    matchRaw: true,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'shaderlab-block',
    label: 'SubShader／Pass {}',
    languages: ['shaderlab'],
    pattern: String.raw`^[ \t]*(?<name>SubShader|Pass)(?=[ \t\r\n]*${OPEN_BRACE})`,
    kind: 'block',
    body: 'brace',
  },
];

export const shader: LanguageDef = {
  syntax: { hlsl: 'shader', glsl: 'shader', shaderlab: 'shader' },
  extensions: {
    '.hlsl': 'hlsl',
    '.hlsli': 'hlsl',
    '.fx': 'hlsl',
    '.fxh': 'hlsl',
    '.glsl': 'glsl',
    '.vert': 'glsl',
    '.frag': 'glsl',
    '.geom': 'glsl',
    '.comp': 'glsl',
    '.tesc': 'glsl',
    '.tese': 'glsl',
    '.shader': 'shaderlab',
  },
  projectExtensions: ['hlsl', 'hlsli', 'fx', 'fxh', 'glsl', 'vert', 'frag', 'geom', 'comp', 'tesc', 'tese', 'shader'],
  rules,
};
