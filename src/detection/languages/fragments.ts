export const TEMPLATE_FILES_PLACEHOLDER = '${templateFiles}';

const G_TEXT = String.raw`[^;{}()<>\n]*`;
export const GENERIC = String.raw`<${G_TEXT}(?:<${G_TEXT}(?:<${G_TEXT}>${G_TEXT})*>${G_TEXT})*>`;
export const HAS_BODY = String.raw`(?=[^;{}]*\{)`;
export const PARAMS = String.raw`\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)`;
export const ANNOTATIONS = String.raw`(?:@[A-Za-z_][\w.]*(?:\([^)\n]*\))?[ \t]+)*`;
export const J_KW = 'if|else|for|while|do|switch|case|return|new|throw|try|catch|finally|synchronized|assert|yield|import|package|throws';
export const JVM_TYPE = String.raw`[A-Za-z_][\w.]*(?:${GENERIC})?(?:\[[, ]*\])*`;
