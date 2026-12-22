import { DetectionRule, Syntax } from '../types';
import { astro } from './astro';
import { bat } from './bat';
import { blade } from './blade';
import { cCpp } from './cCpp';
import { cmake } from './cmake';
import { csharp } from './csharp';
import { dart } from './dart';
import { LanguageDef } from './define';
import { django } from './django';
import { dockerfile } from './dockerfile';
import { elixir } from './elixir';
import { fortran } from './fortran';
import { fsharp } from './fsharp';
import { gdscript } from './gdscript';
import { go } from './go';
import { graphql } from './graphql';
import { groovy } from './groovy';
import { haskell } from './haskell';
import { java } from './java';
import { javascript } from './javascript';
import { julia } from './julia';
import { kotlin } from './kotlin';
import { lua } from './lua';
import { makefile } from './makefile';
import { markdown } from './markdown';
import { matlab } from './matlab';
import { perl } from './perl';
import { php } from './php';
import { powershell } from './powershell';
import { prisma } from './prisma';
import { proto } from './proto';
import { python } from './python';
import { r } from './r';
import { ruby } from './ruby';
import { rust } from './rust';
import { scala } from './scala';
import { shader } from './shader';
import { shell } from './shell';
import { solidity } from './solidity';
import { sql } from './sql';
import { swift } from './swift';
import { terraform } from './terraform';
import { vb } from './vb';
import { verilog } from './verilog';
import { vueSvelte } from './vueSvelte';
import { zig } from './zig';

export { TEMPLATE_FILES_PLACEHOLDER } from './fragments';
export { LanguageDef } from './define';

export const LANGUAGES: LanguageDef[] = [
  javascript,
  python,
  cCpp,
  rust,
  go,
  java,
  csharp,
  kotlin,
  swift,
  php,
  ruby,
  markdown,
  django,
  proto,
  vueSvelte,
  shell,
  sql,
  lua,
  dart,
  scala,
  elixir,
  powershell,
  r,
  haskell,
  zig,
  groovy,
  dockerfile,
  makefile,
  bat,
  cmake,
  terraform,
  perl,
  astro,
  shader,
  solidity,
  gdscript,
  graphql,
  prisma,
  blade,
  matlab,
  julia,
  fortran,
  verilog,
  fsharp,
  vb,
];

export const BUILTIN_RULES: DetectionRule[] = LANGUAGES.flatMap((l) => (l.patternsAsWritten ? l.rules : l.rules.map((r) => ({ ...r, allLetters: true }))));

export const EXT_LANGUAGE: Record<string, string> = Object.assign({}, ...LANGUAGES.map((l) => l.extensions));

export const FILENAME_LANGUAGE: Record<string, string> = Object.assign(
  {},
  ...LANGUAGES.map((l) =>
    Object.fromEntries(Object.entries(l.filenames ?? {}).map(([k, v]) => [k.toLowerCase(), v])),
  ),
);

export const FILENAME_PATTERNS: { pattern: string; language: string; beforeExtension: boolean }[] = LANGUAGES.flatMap((l) =>
  Object.entries(l.filenamePatterns ?? {}).map(([pattern, language]) => ({
    pattern,
    language,
    beforeExtension: !!l.patternsBeforeExtension,
  })),
);

export const PROJECT_EXTENSIONS: string[] = LANGUAGES.flatMap((l) => l.projectExtensions);

export const PROJECT_FILENAMES: string[] = LANGUAGES.flatMap((l) => l.projectFilenames ?? []);

const SYNTAX: Record<string, Syntax> = Object.assign({}, ...LANGUAGES.map((l) => l.syntax));

export function syntaxForLanguage(languageId: string): Syntax {
  return SYNTAX[languageId] ?? 'none';
}
