import { Syntax } from '../types';
import { syntaxForLanguage } from '../languages';
import { maskAstro } from './astro';
import { maskBat } from './bat';
import { maskBlade } from './blade';
import { C_FAMILY, maskCFamily } from './cFamily';
import { maskCMake } from './cmake';
import { maskDart } from './dart';
import { maskDockerfile } from './dockerfile';
import { maskElixir } from './elixir';
import { maskFortran } from './fortran';
import { maskFsharp } from './fsharp';
import { maskGraphql } from './graphql';
import { maskGroovy } from './groovy';
import { maskHaskell } from './haskell';
import { maskJs } from './js';
import { maskJulia } from './julia';
import { maskLua } from './lua';
import { maskMakefile } from './makefile';
import { maskMarkdown } from './markdown';
import { maskMatlab } from './matlab';
import { maskPerl } from './perl';
import { maskPhp } from './php';
import { maskPowerShell } from './powershell';
import { maskPython } from './python';
import { maskR } from './r';
import { maskRuby } from './ruby';
import { maskScala } from './scala';
import { maskSfc } from './sfc';
import { maskShell } from './shell';
import { maskSql } from './sql';
import { maskTemplate } from './template';
import { maskTerraform } from './terraform';
import { maskVb } from './vb';
import { maskZig } from './zig';

export { syntaxForLanguage };

export function maskText(text: string, syntax: Syntax): string {
  if (text.charCodeAt(0) === 0xfeff) {
    return maskText(` ${text.slice(1)}`, syntax);
  }
  switch (syntax) {
    case 'c':
      return maskJs(text, false);
    case 'jsx':
      return maskJs(text, true);
    case 'python':
      return maskPython(text);
    case 'template':
      return maskTemplate(text);
    case 'markdown':
      return maskMarkdown(text);
    case 'ruby':
      return maskRuby(text);
    case 'php':
      return maskPhp(text);
    case 'shell':
      return maskShell(text);
    case 'sql':
      return maskSql(text);
    case 'sfc':
      return maskSfc(text);
    case 'dart':
      return maskDart(text);
    case 'scala':
      return maskScala(text);
    case 'lua':
      return maskLua(text);
    case 'elixir':
      return maskElixir(text);
    case 'powershell':
      return maskPowerShell(text);
    case 'r':
      return maskR(text);
    case 'haskell':
      return maskHaskell(text);
    case 'zig':
      return maskZig(text);
    case 'groovy':
      return maskGroovy(text);
    case 'dockerfile':
      return maskDockerfile(text);
    case 'makefile':
      return maskMakefile(text);
    case 'bat':
      return maskBat(text);
    case 'cmake':
      return maskCMake(text);
    case 'terraform':
      return maskTerraform(text);
    case 'perl':
      return maskPerl(text);
    case 'astro':
      return maskAstro(text);
    case 'graphql':
      return maskGraphql(text);
    case 'blade':
      return maskBlade(text);
    case 'matlab':
      return maskMatlab(text);
    case 'julia':
      return maskJulia(text);
    case 'fortranFree':
      return maskFortran(text, false);
    case 'fortranFixed':
      return maskFortran(text, true);
    case 'fsharp':
      return maskFsharp(text);
    case 'vb':
      return maskVb(text);
    default: {
      const family = C_FAMILY[syntax];
      return family ? maskCFamily(text, family) : text;
    }
  }
}
