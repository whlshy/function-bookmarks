import { field, named } from './nodes.mjs';

export const php = {
  id: 'php',
  label: 'PHP',
  projects: [['laravel/framework', 'v11.0.0'], ['symfony/symfony', 'v7.0.0'], ['WordPress/WordPress', '6.5']],
  extensions: ['.php'],
  grammarsFor: () => ['php'],
  types: ['class_declaration', 'interface_declaration', 'trait_declaration', 'enum_declaration', 'method_declaration', 'function_definition'],
  describe(node) {
    if (node.type === 'function_definition') {
      return named(node, 'function');
    }
    if (node.type !== 'method_declaration') {
      return named(node, 'class', { end: field(node, 'body') ?? node });
    }
    return field(node, 'body') ? named(node, 'method') : undefined;
  },
};
