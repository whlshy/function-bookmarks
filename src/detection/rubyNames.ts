export const RUBY_NAME = String.raw`[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*`;
export const RUBY_OPERATOR = String.raw`\[\]=?|\*\*|<=>|===?|=~|![=~]?|<<|>>|[<>]=?|[-+~]@?|[*/%&|^\x60]`;
const OWNER = String.raw`(?:(?:@@?|\$)?${RUBY_NAME}|\((?:[^()\r\n]|\([^()\r\n]*\))*\))(?:\.|::)[ \t]*`;
export const RUBY_METHOD = String.raw`(?:${OWNER})?(?:${RUBY_NAME}[?!=]?|${RUBY_OPERATOR})`;
