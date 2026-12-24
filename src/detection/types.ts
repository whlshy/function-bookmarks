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

export type BodyLocation = number | { end: number };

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
  notDirectlyIn?: string[];
  nameTemplate?: string;
  matchRaw?: boolean;
  hideChildren?: string[];
  include?: string[];
  enabled?: boolean;
  optionalBody?: boolean;
  mergeClauses?: boolean;
  isConstructor?: boolean;
  locateBody?: (source: MaskedText, found: { start: number; end: number; name: string }) => BodyLocation | undefined;
  nameFrom?: (source: MaskedText, nameStart: number, headerEnd: number) => string;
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
  sharedFromLine?: number;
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
  | 'swift'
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
