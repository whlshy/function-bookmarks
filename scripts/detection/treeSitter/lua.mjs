import { field, isCode, onOneLine } from './nodes.mjs';

const COMMENT_THAT_RESETS_THE_SCANNER = '--[[]]';
const INDEXED_RE = /[[(]/;
const ASSIGNMENTS = ['local_variable_declaration', 'variable_assignment'];

function assigned(value) {
  const isFallback = value.parent?.type === 'binary_expression' && field(value.parent, 'left').id === value.id;
  const node = isFallback ? value.parent : value;
  const list = node.parent;
  if (list?.type === 'field') {
    const at = field(list, 'key');
    return at?.type === 'identifier' ? { at, start: list, optional: isFallback } : undefined;
  }
  const assignment = list?.type === 'expression_list' ? list.parent : undefined;
  if (!ASSIGNMENTS.includes(assignment?.type)) {
    return undefined;
  }
  const variables = assignment.namedChildren.find((child) => child.type === 'variable_list').namedChildren.filter(isCode);
  const variable = variables[list.namedChildren.filter(isCode).findIndex(({ id }) => id === node.id)];
  if (!variable || INDEXED_RE.test(variable.text)) {
    return undefined;
  }
  const at = field(variable, 'name') ?? variable;
  return { at, start: assignment, optional: isFallback || variables.length > 1 };
}

export const lua = {
  id: 'lua',
  label: 'Lua',
  projects: [
    ['neovim/neovim', 'v0.9.5'],
    ['Kong/kong', '3.6.0'],
    ['luarocks/luarocks', 'v3.9.2'],
    ['awesomeWM/awesome', 'v4.3'],
    ['LuaLS/lua-language-server', '3.7.4'],
    ['lunarmodules/Penlight', '1.13.1'],
    ['koreader/koreader', 'v2024.01'],
  ],
  extensions: ['.lua'],
  grammarsFor: () => ['lua'],
  beforeParsing: (text) => text.replace(/^\ufeff?/, `$&${COMMENT_THAT_RESETS_THE_SCANNER}`),
  types: ['local_function_definition_statement', 'function_definition_statement', 'function_definition'],
  describe(node) {
    const found = node.type === 'function_definition' ? assigned(node) : { at: field(node, 'name') };
    return found && { ...found, name: onOneLine(found.at.text), group: 'function' };
  },
};
