import { childOf, isCode, named } from './nodes.mjs';

const CONTAINERS = ['struct_declaration', 'enum_declaration', 'union_declaration', 'opaque_declaration'];

function zigTest(node) {
  const string = childOf(node, 'string');
  const name = string?.text.slice(1, -1);
  return name ? { name, at: string.namedChildren[0], group: 'test' } : undefined;
}

function zigType(node) {
  const isDeclared = node.children.some((child) => ['const', 'var'].includes(child.type));
  const value = node.children.slice(node.children.findIndex((child) => child.type === '=') + 1).find((child) => child.isNamed && isCode(child));
  const at = childOf(node, 'identifier');
  return isDeclared && CONTAINERS.includes(value?.type) ? { name: at.text, at, group: 'class', end: value } : undefined;
}

export const zig = {
  id: 'zig',
  label: 'Zig',
  projects: [['ziglang/zig', '0.13.0'], ['tigerbeetle/tigerbeetle', '0.15.3'], ['zigtools/zls', '0.13.0'], ['ghostty-org/ghostty', 'v1.0.0']],
  extensions: ['.zig'],
  grammarsFor: () => ['zig'],
  types: ['variable_declaration', 'function_declaration', 'test_declaration'],
  describe(node) {
    if (node.type === 'variable_declaration') {
      return zigType(node);
    }
    return node.type === 'test_declaration' ? zigTest(node) : named(node, 'function');
  },
};
