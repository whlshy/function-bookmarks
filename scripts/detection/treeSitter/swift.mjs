import { field, named } from './nodes.mjs';

const REQUIREMENT_RE = /^\{\s*(?:(?:get|set|async|throws|mutating|nonmutating)\s*)+\}$/;

export const swift = {
  id: 'swift',
  label: 'Swift',
  projects: [
    ['apple/swift-nio', '2.64.0'],
    ['Alamofire/Alamofire', '5.9.0'],
    ['vapor/vapor', '4.92.4'],
    ['apple/swift-collections', '1.1.0'],
    ['ReactiveX/RxSwift', '6.6.0'],
    ['pointfreeco/swift-composable-architecture', '1.9.2'],
  ],
  misread: /#"""/,
  extensions: ['.swift'],
  grammarsFor: () => ['swift'],
  types: ['class_declaration', 'protocol_declaration', 'function_declaration', 'protocol_function_declaration', 'init_declaration', 'deinit_declaration', 'property_declaration'],
  describe(node) {
    if (node.type === 'property_declaration') {
      const at = field(field(node, 'name'), 'bound_identifier');
      const value = field(node, 'computed_value');
      return at && value && !REQUIREMENT_RE.test(value.text) && { name: at.text, at, group: 'function' };
    }
    if (node.type === 'deinit_declaration') {
      const at = node.children.find((child) => child.type === 'deinit');
      return { name: at.text, at, group: 'function' };
    }
    if (field(node, 'declaration_kind')) {
      const found = named(node, 'class');
      return found && { ...found, name: found.name.replace(/\s*<[^]*>$/, '') };
    }
    return named(node, 'function');
  },
};
