import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const SFC_LANGS = ['vue', 'svelte'];
const langIs = (v: string) => String.raw`[^>]*\blang[ \t]*=[ \t]*["']${v}["']`;
const NO_SRC = String.raw`(?![^>]*\bsrc[ \t]*=)`;
const SCRIPT_END = '</script[ \\t]*>';

const embedded = (id: string, label: string, lang: string, embeddedLanguage: string): DetectionRule => ({
  id,
  label,
  languages: SFC_LANGS,
  pattern: String.raw`<script\b(?=${langIs(lang)})${NO_SRC}[^>]*>`,
  end: SCRIPT_END,
  flags: 'i',
  kind: 'block',
  body: 'embedded',
  embeddedLanguage,
});

const rules: DetectionRule[] = [
  embedded('sfc-script-ts', '<script lang="ts"> 內的 TypeScript', 'ts', 'typescript'),
  embedded('sfc-script-tsx', '<script lang="tsx"> 內的 TSX', 'tsx', 'typescriptreact'),
  {
    id: 'sfc-script',
    label: '<script> 內的 JavaScript',
    languages: SFC_LANGS,
    pattern: String.raw`<script\b(?!${langIs('(?:tsx?|jsx)')})${NO_SRC}[^>]*>`,
    end: SCRIPT_END,
    flags: 'i',
    kind: 'block',
    body: 'embedded',
    embeddedLanguage: 'javascript',
  },
  embedded('sfc-script-jsx', '<script lang="jsx"> 內的 JSX', 'jsx', 'javascriptreact'),
];

export const vueSvelte: LanguageDef = {
  syntax: { vue: 'sfc', svelte: 'sfc' },
  extensions: { '.vue': 'vue', '.svelte': 'svelte' },
  projectExtensions: ['vue', 'svelte'],
  patternsAsWritten: true,
  rules,
};
