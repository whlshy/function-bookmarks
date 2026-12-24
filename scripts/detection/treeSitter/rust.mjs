import { field, named } from './nodes.mjs';

function rustImpl(node) {
  const type = field(node, 'type');
  const trait = field(node, 'trait');
  const at = type.type === 'generic_type' ? field(type, 'type') : type;
  const oneLine = (text) => text.replace(/\s+/g, ' ');
  const negative = trait && node.children.some((child) => child.type === '!') ? '!' : '';
  return { name: trait ? `${negative}${oneLine(trait.text)} for ${oneLine(at.text)}` : oneLine(at.text), at, group: 'class' };
}

export const rust = {
  id: 'rust',
  label: 'Rust',
  projects: [['tokio-rs/tokio', 'tokio-1.36.0'], ['serde-rs/serde', 'v1.0.197'], ['BurntSushi/ripgrep', '14.1.0'], ['rust-lang/rust-analyzer', '2024-03-04']],
  extensions: ['.rs'],
  grammarsFor: () => ['rust'],
  notParsed: ['macro_invocation', 'macro_definition'],
  types: ['impl_item', 'struct_item', 'enum_item', 'trait_item', 'union_item', 'mod_item', 'function_item', 'macro_definition'],
  describe(node) {
    if (node.type === 'impl_item') {
      return rustImpl(node);
    }
    if (node.type === 'mod_item' && !field(node, 'body')) {
      return undefined;
    }
    return named(node, 'other');
  },
};
