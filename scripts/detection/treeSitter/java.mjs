import { field, named } from './nodes.mjs';

export const java = {
  id: 'java',
  label: 'Java',
  projects: [['spring-projects/spring-framework', 'v6.1.0'], ['google/guava', 'v33.0.0'], ['apache/commons-lang', 'rel/commons-lang-3.14.0']],
  extensions: ['.java'],
  grammarsFor: () => ['java'],
  types: [
    'class_declaration',
    'interface_declaration',
    'enum_declaration',
    'record_declaration',
    'annotation_type_declaration',
    'method_declaration',
    'constructor_declaration',
    'compact_constructor_declaration',
  ],
  describe(node) {
    if (!/method|constructor/.test(node.type)) {
      return named(node, 'class');
    }
    return field(node, 'body') ? named(node, 'method', { onlyIn: 'class' }) : undefined;
  },
};
