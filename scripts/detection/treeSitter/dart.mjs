import { childOf, field } from './nodes.mjs';

const TYPES = ['class_definition', 'mixin_declaration', 'enum_declaration', 'extension_declaration', 'extension_type_declaration'];
const CONSTRUCTORS = ['constructor_signature', 'constant_constructor_signature', 'factory_constructor_signature', 'redirecting_factory_constructor_signature'];
const FUNCTIONS = ['function_signature', 'getter_signature', 'setter_signature', 'operator_signature'];

function dartType(node) {
  const at = field(node, 'name') ?? childOf(childOf(node, 'mixin_application_class') ?? node, 'identifier');
  return at && { name: at.text, at, group: 'class' };
}

function wholeSignature(node) {
  return ['method_signature', 'declaration', 'lambda_expression', 'local_function_declaration'].includes(node.parent?.type) ? wholeSignature(node.parent) : node;
}

function nextPart(node) {
  let next = node.nextSibling;
  while (next?.type.includes('comment')) {
    next = next.nextSibling;
  }
  return next ?? undefined;
}

function bodyOf(whole) {
  const next = nextPart(whole);
  return whole.type === 'local_function_declaration' ? whole : next?.type === 'function_body' ? next : undefined;
}

function ownerName(node) {
  const owner = node.parent && TYPES.includes(node.parent.type) ? node.parent : undefined;
  return owner ? dartType(owner)?.name : node.parent && ownerName(node.parent);
}

function dartConstructor(node) {
  const parameters = childOf(node, 'formal_parameter_list');
  const at = childOf(node, 'identifier');
  return at && { name: node.text.slice(at.startIndex - node.startIndex, parameters.startIndex - node.startIndex).trim(), at, optional: at.text !== ownerName(node) };
}

function dartFunction(node) {
  if (node.type !== 'operator_signature') {
    const at = field(node, 'name');
    return at && { name: at.text, at };
  }
  const at = node.children.find((child) => child.type === 'operator');
  const parameters = childOf(node, 'formal_parameter_list');
  return at && { name: node.text.slice(at.startIndex - node.startIndex, parameters.startIndex - node.startIndex).trim(), at };
}

export const dart = {
  id: 'dart',
  label: 'Dart',
  projects: [['flutter/flutter', '3.19.0'], ['dart-lang/http', 'http-v1.2.1']],
  extensions: ['.dart'],
  grammarsFor: () => ['dart'],
  types: [...TYPES, ...CONSTRUCTORS, ...FUNCTIONS],
  describe(node) {
    if (TYPES.includes(node.type)) {
      return dartType(node);
    }
    const whole = wholeSignature(node);
    const body = bodyOf(whole);
    if (CONSTRUCTORS.includes(node.type)) {
      const semicolon = nextPart(whole);
      return { ...dartConstructor(node), start: whole, end: body ?? (semicolon?.type === ';' ? semicolon : whole), group: 'method', onlyIn: 'class' };
    }
    return body && { ...dartFunction(node), start: whole, end: body, group: 'method' };
  },
};
