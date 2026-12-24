import { childOf } from './nodes.mjs';

const PREFIXES = String.raw`(?:@[\w.]+(?:\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*|\s+)|(?:public|private|protected|internal|expect|actual|external|open|abstract|final|sealed|annotation|enum|data|value|inner|suspend|inline|operator|infix|tailrec|override)\s+)*`;
const HEADER_CUT_SHORT_RE = new RegExp(String.raw`^\s*(?:where\s|${PREFIXES}constructor\s*\()`);
const READ_AS_EXPRESSION_RE = new RegExp(String.raw`^${PREFIXES}(fun|class|interface|object)\s+(?:\w+\.)*(?=\w)`);

const withoutComments = (text) => text.replace(/\/\/.*|\/\*[^]*?\*\//g, (comment) => ' '.repeat(comment.length));

function codeAfter(node) {
  const { rootNode } = node.tree;
  return withoutComments(rootNode.text.slice(node.endIndex - rootNode.startIndex));
}

function declarationReadAsExpression(node) {
  if (node.parent.type === 'prefix_expression' || !childOf(node, 'annotation')) {
    return undefined;
  }
  const code = withoutComments(node.text);
  const found = READ_AS_EXPRESSION_RE.exec(code);
  const at = found && node.descendantForIndex(node.startIndex + found[0].length);
  const hasBody = found && /^.*\{/.test(code.slice(found[0].length));
  return at && { name: at.text, at, end: hasBody ? node : at, group: found[1] === 'fun' ? 'function' : 'class' };
}

function declaredType(node, found) {
  if (childOf(node, 'class_body', 'enum_class_body') || !HEADER_CUT_SHORT_RE.test(codeAfter(node))) {
    return found;
  }
  return node.tree.rootNode.hasError ? undefined : { ...found, end: node.nextNamedSibling };
}

export const kotlin = {
  id: 'kotlin',
  label: 'Kotlin',
  projects: [['Kotlin/kotlinx.coroutines', '1.8.0'], ['square/okhttp', 'parent-4.12.0'], ['ktorio/ktor', '2.3.9'], ['arrow-kt/arrow', '1.2.1'], ['detekt/detekt', 'v1.23.5']],
  extensions: ['.kt', '.kts'],
  grammarsFor: () => ['kotlin'],
  types: ['class_declaration', 'object_declaration', 'companion_object', 'function_declaration', 'secondary_constructor', 'prefix_expression'],
  describe(node) {
    if (node.type === 'prefix_expression') {
      return declarationReadAsExpression(node);
    }
    if (node.type === 'secondary_constructor') {
      const at = node.children.find((child) => child.type === 'constructor');
      return { name: at.text, at, group: 'method' };
    }
    if (node.type === 'function_declaration') {
      const at = childOf(node, 'simple_identifier');
      return at && { name: at.text, at, group: 'function' };
    }
    const at = childOf(node, 'type_identifier');
    const found = at && { name: at.text, at, group: 'class' };
    return node.type === 'class_declaration' && found ? declaredType(node, found) : found;
  },
};
