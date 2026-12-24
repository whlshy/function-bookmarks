export const field = (node, name) => node?.childForFieldName(name) ?? undefined;
export const childOf = (node, ...types) => node?.namedChildren.find((child) => types.includes(child.type));
export const isCode = (node) => node.type !== 'comment';

export function named(node, group, more = {}) {
  const at = field(node, 'name');
  return at && { name: at.text, at, group, ...more };
}

export function onOneLine(name, separator = '') {
  return name.includes('\n') ? name.split('\n').map((line) => line.trim()).join(separator) : name;
}
