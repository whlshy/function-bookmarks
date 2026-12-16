import { DetectionRule, Syntax } from '../types';
import { cCpp } from './cCpp';
import { csharp } from './csharp';
import { dart } from './dart';
import { LanguageDef } from './define';
import { django } from './django';
import { elixir } from './elixir';
import { go } from './go';
import { groovy } from './groovy';
import { haskell } from './haskell';
import { java } from './java';
import { javascript } from './javascript';
import { kotlin } from './kotlin';
import { lua } from './lua';
import { markdown } from './markdown';
import { php } from './php';
import { powershell } from './powershell';
import { proto } from './proto';
import { python } from './python';
import { r } from './r';
import { ruby } from './ruby';
import { rust } from './rust';
import { scala } from './scala';
import { shell } from './shell';
import { sql } from './sql';
import { swift } from './swift';
import { vueSvelte } from './vueSvelte';
import { zig } from './zig';

export { TEMPLATE_FILES_PLACEHOLDER } from './fragments';
export { LanguageDef } from './define';

export const LANGUAGES: LanguageDef[] = [javascript, python, cCpp, rust, go, java, csharp, kotlin, swift, php, ruby, markdown, django, proto, vueSvelte, shell, sql, lua, dart, scala, elixir, powershell, r, haskell, zig, groovy];

export const BUILTIN_RULES: DetectionRule[] = LANGUAGES.flatMap((l) => l.rules);

export const EXT_LANGUAGE: Record<string, string> = Object.assign({}, ...LANGUAGES.map((l) => l.extensions));

export const FILENAME_LANGUAGE: Record<string, string> = Object.assign(
  {},
  ...LANGUAGES.map((l) =>
    Object.fromEntries(Object.entries(l.filenames ?? {}).map(([k, v]) => [k.toLowerCase(), v])),
  ),
);

export const FILENAME_PATTERNS: { pattern: string; language: string }[] = LANGUAGES.flatMap((l) =>
  Object.entries(l.filenamePatterns ?? {}).map(([pattern, language]) => ({ pattern, language })),
);

export const PROJECT_EXTENSIONS: string[] = LANGUAGES.flatMap((l) => l.projectExtensions);

export const PROJECT_FILENAMES: string[] = LANGUAGES.flatMap((l) => l.projectFilenames ?? []);

const SYNTAX: Record<string, Syntax> = Object.assign({}, ...LANGUAGES.map((l) => l.syntax));

export function syntaxForLanguage(languageId: string): Syntax {
  return SYNTAX[languageId] ?? 'none';
}
