import { field, isCode, named } from './nodes.mjs';

const BLANK_LINE_RE = /\n[ \t\r]*\n/;
const isScalaCode = (node) => isCode(node) && node.type !== 'block_comment';

function lastCode(node) {
  const last = /string/.test(node.type) ? undefined : node.children.findLast((child) => isScalaCode(child) && child.text.trim() !== '');
  return last ? lastCode(last) : node;
}

function isCutOff(node) {
  return node.isError || node.nextSibling?.isError || (node.parent?.endIndex === node.endIndex && isCutOff(node.parent));
}

function isInside(node, type) {
  return node.parent ? node.parent.type === type || isInside(node.parent, type) : false;
}

function endOf(node) {
  const root = node.tree.rootNode;
  const text = (from, to) => root.text.slice(from - root.startIndex, to - root.startIndex);
  const body = field(node, 'body');
  if (!body) {
    const next = node.nextNamedSibling;
    return next?.type === 'block' && !BLANK_LINE_RE.test(text(node.endIndex, next.startIndex)) ? next : node;
  }
  const before = node.children.findLast((child) => child.endIndex <= body.startIndex && isScalaCode(child));
  if (body.type === 'template_body' && BLANK_LINE_RE.test(text(before.endIndex, body.startIndex))) {
    return before;
  }
  return body.type === 'indented_block' && body.startPosition.column <= node.startPosition.column ? body.namedChildren.find(isScalaCode) : node;
}

export const scala = {
  id: 'scala',
  label: 'Scala',
  projects: [['scala/scala', 'v2.13.13'], ['typelevel/cats', 'v2.10.0'], ['scala/scala3', '3.4.0']],
  misread: /\/\/ error\b|^[ \t]*end [^\w\s`]+$/m,
  extensions: ['.scala'],
  grammar: {
    url: 'https://github.com/tree-sitter/tree-sitter-scala/releases/download/v0.26.15/tree-sitter-scala.wasm',
    sha256: '25c4c27e5bf60ccfae0b4dc7a986b3f18de59ebfb809259583f9fb7ca348669d',
  },
  grammarsFor: () => ['scala'],
  types: ['class_definition', 'object_definition', 'trait_definition', 'enum_definition', 'package_object', 'function_definition', 'function_declaration'],
  describe: (node) => (isCutOff(node) ? undefined : named(node, 'other', { end: lastCode(endOf(node)), optional: isInside(node, 'interpolation') })),
};
