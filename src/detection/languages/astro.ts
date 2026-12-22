import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const ASTRO_LANGS = ['astro'];
const langIs = (v: string) => String.raw`[^>]*\blang[ \t]*=[ \t]*["']${v}["']`;
const NO_SRC = String.raw`(?![^>]*\ssrc[ \t]*=)`;
const NO_JSON = String.raw`(?![^>]*\btype[ \t]*=[ \t]*["']application\/(?:ld\+)?json["'])`;
const SCRIPT_END = '</script[ \\t]*>';

const rules: DetectionRule[] = [
  {
    id: 'astro-frontmatter',
    label: '--- frontmatter 內的 TypeScript',
    languages: ASTRO_LANGS,
    pattern: String.raw`(?<![\s\S])[ \t\r\n]*---[ \t]*\r?\n`,
    end: String.raw`^[ \t]*---[ \t]*(?:\r?\n|$)`,
    kind: 'block',
    body: 'embedded',
    embeddedLanguage: 'typescript',
  },
  {
    id: 'astro-script-tsx',
    label: '<script lang="tsx"> 內的 TSX',
    languages: ASTRO_LANGS,
    pattern: String.raw`<script\b(?=${langIs('tsx')})${NO_SRC}[^>]*>`,
    end: SCRIPT_END,
    flags: 'i',
    kind: 'block',
    body: 'embedded',
    embeddedLanguage: 'typescriptreact',
  },
  {
    id: 'astro-script-jsx',
    label: '<script lang="jsx"> 內的 JSX',
    languages: ASTRO_LANGS,
    pattern: String.raw`<script\b(?=${langIs('jsx')})${NO_SRC}[^>]*>`,
    end: SCRIPT_END,
    flags: 'i',
    kind: 'block',
    body: 'embedded',
    embeddedLanguage: 'javascriptreact',
  },
  {
    id: 'astro-script',
    label: '<script> 內的 TypeScript／JavaScript',
    languages: ASTRO_LANGS,
    pattern: String.raw`<script\b(?!${langIs('(?:tsx|jsx)')})${NO_SRC}${NO_JSON}[^>]*>`,
    end: SCRIPT_END,
    flags: 'i',
    kind: 'block',
    body: 'embedded',
    embeddedLanguage: 'typescript',
  },
];

export const astro: LanguageDef = {
  syntax: { astro: 'astro' },
  extensions: { '.astro': 'astro' },
  projectExtensions: ['astro'],
  patternsAsWritten: true,
  rules,
};
