import { MaskedText } from './maskedText';

export type SymbolKindName =
  | 'function'
  | 'method'
  | 'class'
  | 'block'
  | 'partial'
  | 'macro'
  | 'event'
  | 'request'
  | 'heading'
  | 'reference';

export type BodyKind =
  | 'brace'
  | 'indent'
  | 'pair'
  | 'line'
  | 'call'
  | 'heading'
  | 'embedded'
  | 'end'
  | 'statement'
  | 'indentBlock'
  | 'braceOrIndent'
  | 'blockEnd';

export interface DetectionRule {
  id: string;
  label?: string;
  languages: string[];
  pattern: string;
  flags?: string;
  kind: SymbolKindName;
  body: BodyKind;
  end?: string;
  embeddedLanguage?: string;
  within?: SymbolKindName[];
  nameTemplate?: string;
  matchRaw?: boolean;
  hideChildren?: string[];
  include?: string[];
  enabled?: boolean;
  optionalBody?: boolean;
  mergeClauses?: boolean;
  isConstructor?: boolean;
  accepts?: (source: MaskedText, found: { start: number; end: number; name: string }) => boolean;
  allLetters?: boolean;
}

export interface DetectedSymbol {
  name: string;
  kind: SymbolKindName;
  ruleId: string;
  startLine: number;
  endLine: number;
  nameLine: number;
  nameStartCol: number;
  nameEndCol: number;
  startOffset: number;
  endOffset: number;
  target?: string;
  path: string;
  children: DetectedSymbol[];
}

export interface RuleError {
  ruleId: string;
  message: string;
}

export interface DetectionResult {
  symbols: DetectedSymbol[];
  errors: RuleError[];
}

export type Syntax =
  | 'c'
  | 'jsx'
  | 'python'
  | 'template'
  | 'markdown'
  | 'cpp'
  | 'rust'
  | 'go'
  | 'java'
  | 'groovy'
  | 'kotlin'
  | 'csharp'
  | 'php'
  | 'ruby'
  | 'proto'
  | 'shell'
  | 'sql'
  | 'scala'
  | 'dart'
  | 'lua'
  | 'elixir'
  | 'powershell'
  | 'r'
  | 'haskell'
  | 'zig'
  | 'sfc'
  | 'dockerfile'
  | 'makefile'
  | 'bat'
  | 'cmake'
  | 'terraform'
  | 'perl'
  | 'astro'
  | 'shader'
  | 'solidity'
  | 'graphql'
  | 'prisma'
  | 'blade'
  | 'matlab'
  | 'julia'
  | 'fortranFree'
  | 'fortranFixed'
  | 'verilog'
  | 'fsharp'
  | 'vb'
  | 'none';
