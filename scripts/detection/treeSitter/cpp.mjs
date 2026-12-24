import { childOf, field, named } from './nodes.mjs';

const MACRO_CALL_RE = /\b[A-Z][A-Z0-9_]+\s*\(/;
const CPP_ONLY_RE = /^[ \t]*(?:namespace|class|template|using)\b|::/m;

function withoutTypeArguments(name) {
  return name.replace(/\s*<[^]*>$/, '');
}

function cppConversion(node) {
  const header = node.text.slice(0, field(node, 'body').startIndex - node.startIndex);
  const found = /(?:[\w:<>]*::)?\boperator\s+[\w:][^()]*(?=\()/.exec(header);
  const name = found && found[0].trim();
  return name && !/\boperator\s+(?:new|delete|co_await)\b/.test(name) ? { name, at: node.descendantForIndex(node.startIndex + found.index) } : undefined;
}

function cppFunction(node) {
  let at = field(node, 'declarator');
  let takesParameters = false;
  while (at && !/identifier$|_name$|operator_cast|template_function/.test(at.type)) {
    takesParameters ||= at.type === 'function_declarator';
    at = field(at, 'declarator') ?? at.namedChildren.find((child) => /declarator|identifier|_name$|operator_cast/.test(child.type));
  }
  const name = at?.text.replace(/\s*\n\s*/g, '');
  return cppConversion(node) ?? (at && { name: /\boperator\b/.test(name) ? name : withoutTypeArguments(name), at, optional: !takesParameters });
}

function cppStart(node) {
  const wraps = ['template_declaration', 'linkage_specification'].includes(node.parent?.type);
  return wraps ? cppStart(node.parent) : node;
}

const GOOGLE_TEST_RE = /^(?:TYPED_)?TEST(?:_[FP])?$/;

function googleTest(node) {
  const declarator = field(node, 'declarator');
  const parameters = childOf(declarator, 'parameter_list');
  if (field(node, 'type') || !parameters || !GOOGLE_TEST_RE.test(field(declarator, 'declarator')?.text)) {
    return undefined;
  }
  const [suite, name, ...others] = parameters.namedChildren;
  return name && !others.length && { name: `${suite.text}.${name.text}`, at: name, group: 'test' };
}

export const cpp = {
  id: 'cpp',
  label: 'C／C++',
  projects: [
    ['abseil/abseil-cpp', '20240116.1'],
    ['fmtlib/fmt', '10.2.1'],
    ['google/leveldb', '1.23'],
    ['nlohmann/json', 'v3.11.3'],
    ['redis/redis', '7.2.4'],
    ['git/git', 'v2.44.0'],
    ['postgres/postgres', 'REL_16_2'],
  ],
  misread: /^[A-Z][A-Z0-9_]*\([^()\n]*\)\s+int\n\w+\(/m,
  extensions: ['.c', '.h', '.cpp', '.cc', '.cxx', '.hpp', '.hh'],
  grammarsFor: (extension, text) => (extension === '.c' ? ['c'] : extension !== '.h' || CPP_ONLY_RE.test(text) ? ['cpp'] : ['c', 'cpp']),
  types: ['namespace_definition', 'class_specifier', 'struct_specifier', 'union_specifier', 'enum_specifier', 'function_definition'],
  describe(node) {
    if (node.type !== 'function_definition') {
      const found = field(node, 'body') && named(node, node.type === 'namespace_definition' ? 'namespace' : 'class', { start: cppStart(node) });
      return found && { ...found, name: withoutTypeArguments(found.name) };
    }
    const test = googleTest(node);
    if (test) {
      return test;
    }
    const found = field(node, 'body')?.type === 'compound_statement' && cppFunction(node);
    if (!found) {
      return undefined;
    }
    const isMacro = MACRO_CALL_RE.test(node.text.slice(0, field(node, 'body')?.startIndex - node.startIndex)) || (!field(node, 'type') && found.at.type === 'identifier' && ownerName(node) !== found.name);
    const hidesName = /^\s*\(\s*\w+\s*\)\s*\(/.test(node.text.slice(found.at.endIndex - node.startIndex));
    return { ...found, start: cppStart(node), group: 'function', optional: found.optional || isMacro || hidesName };
  },
};

function ownerName(node) {
  const owner = node.parent?.type === 'field_declaration_list' ? node.parent.parent : undefined;
  return field(owner, 'name')?.text.replace(/<.*$/s, '').split('::').pop();
}
