import { cpp } from './cpp.mjs';
import { childOf, field } from './nodes.mjs';

function className(node) {
  const at = childOf(node, 'identifier');
  const isExtension = node.type !== 'protocol_declaration' && node.children.some((child) => child.type === '(');
  const category = isExtension ? ` (${field(node, 'category')?.text ?? ''})` : '';
  return at && { name: `${at.text}${category}`, at, group: 'class' };
}

function selector(node) {
  const parts = node.namedChildren.filter((child) => ['identifier', 'method_parameter'].includes(child.type));
  const at = parts.find((part) => part.type === 'identifier');
  const name = parts.map((part) => (part.type === 'identifier' ? part.text : ':')).join('');
  return at && { name, at, group: 'method' };
}

export const objc = {
  id: 'objc',
  label: 'Objective-C',
  projects: [['AFNetworking/AFNetworking', '4.0.1'], ['SDWebImage/SDWebImage', '5.19.0'], ['TextureGroup/Texture', '3.1.0'], ['ccgus/fmdb', '2.7.5'], ['adium/adium', '1.5.8'], ['sequelpro/sequelpro', 'release-1.1.2'], ['BradLarson/GPUImage', '0.1.7'], ['facebook/facebook-ios-sdk', 'v9.3.0']],
  extensions: ['.m', '.h'],
  grammarsFor: () => ['objc'],
  types: ['class_interface', 'class_implementation', 'protocol_declaration', 'method_definition', ...cpp.types],
  describe(node) {
    if (node.type === 'method_definition') {
      return selector(node);
    }
    return /^class_i|protocol/.test(node.type) ? className(node) : cpp.describe(node);
  },
};
