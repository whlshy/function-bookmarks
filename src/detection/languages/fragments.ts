import { OPEN_BRACE } from '../mask/common';

export const TEMPLATE_FILES_PLACEHOLDER = '${templateFiles}';

const G_TEXT = String.raw`[^;{}()<>\n]*`;
export const GENERIC = String.raw`<${G_TEXT}(?:<${G_TEXT}(?:<${G_TEXT}>${G_TEXT})*>${G_TEXT})*>`;
const C_TEXT = String.raw`(?:[^;{}<>]|\{\}){0,400}`;
const C_TEXT_WITH_SHIFTS = String.raw`(?:[^;{}<>]|\{\}|(?<!<)<<(?!<)|\((?=[^(){};]*>)[^(){};]*\)){0,400}`;
const nested = (depth: number, text: string): string => (depth === 0 ? '' : String.raw`<${text}${depth > 1 ? `(?:${nested(depth - 1, text)}${text})*` : ''}>`);
export const GENERIC_WITH_CALLS = nested(5, C_TEXT);
export const GENERIC_WITH_SHIFTS = nested(5, C_TEXT_WITH_SHIFTS);
const nestedPairs = (open: string, close: string, content: string, depth: number): string =>
  `${open}(?:${content}${depth > 1 ? `|${nestedPairs(open, close, content, depth - 1)}` : ''})*${close}`;
export const TYPE_ARGUMENTS = nestedPairs('<', '>', '[^;{}<>-]|->|-(?!>)', 20);
export const ARGUMENTS = nestedPairs('\\(', '\\)', '[^()]', 20);
export const NOT_TWO_WORDS = String.raw`(?![A-Za-z_]\w*[ \t]+[\w\x60@])`;
export const NAME_BELOW = String.raw`(?:[ \t]+|[ \t]*\r?\n[ \t]*(?=[A-Za-z_$][\w$]*\s*[<:{(]))`;
export const AFTER_TYPE = String.raw`(?:[ \t]+|[ \t]*\r?\n[ \t]*)`;
export const HAS_BODY = String.raw`(?=[^;{}]*${OPEN_BRACE})`;
export const PARAMS = String.raw`\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)`;
export const ANNOTATIONS = String.raw`(?:@[A-Za-z_$][\w$.]*(?:${ARGUMENTS})?[ \t]+)*`;
export const J_KW = 'if|else|for|while|do|switch|case|return|new|throw|try|catch|finally|synchronized|assert|yield|import|package|throws';
export const DECLARATION_WORDS = 'class|interface|enum|record|struct|namespace|public|protected|private|internal|static|abstract|final|sealed|override|virtual|extern|unsafe|partial|readonly|required|default|native|transient|volatile|strictfp|async|const';
