import { field, isCode, named } from './nodes.mjs';

function goReceiver(node) {
  const receivers = field(node, 'receiver').namedChildren.filter(isCode);
  let type = field(receivers[0], 'type');
  if (receivers.length !== 1 || receivers[0].childrenForFieldName('name').length > 1) {
    return undefined;
  }
  while (type && type.type !== 'type_identifier') {
    type = field(type, 'type') ?? type.namedChildren.find(isCode);
  }
  return type?.text;
}

export const go = {
  id: 'go',
  label: 'Go',
  projects: [['golang/go', 'go1.23.0'], ['gin-gonic/gin', 'v1.10.0']],
  misread: /^\/\/ errorcheck|\/\* ERROR/m,
  extensions: ['.go'],
  grammarsFor: () => ['go'],
  types: ['function_declaration', 'method_declaration', 'type_spec'],
  describe(node) {
    if (node.type === 'type_spec') {
      const type = field(node, 'type');
      const isFirst = node.parent.namedChildren.find(isCode)?.id === node.id;
      return ['struct_type', 'interface_type'].includes(type?.type) ? named(node, 'class', { start: isFirst ? node.parent : node, end: type }) : undefined;
    }
    const found = named(node, 'function', { optional: !field(node, 'body') });
    if (node.type !== 'method_declaration') {
      return found;
    }
    const receiver = goReceiver(node);
    return receiver && { ...found, name: `${receiver}.${found.name}` };
  },
};
