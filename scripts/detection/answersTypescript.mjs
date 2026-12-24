import * as fs from 'fs';
import * as path from 'path';
import ts from 'typescript';
import { filesUnder, MAX_FILE_BYTES, ROOT } from './common.mjs';

const FILE_RE = /(?<!\.d)\.(?:[cm]?[jt]s|[jt]sx)$/;
const JQUERY_REQUESTS = ['ajax', 'get', 'post', 'getJSON', 'getScript'];
const REQUESTS = new Map([
  ['$', JQUERY_REQUESTS],
  ['jQuery', JQUERY_REQUESTS],
  ['axios', ['get', 'post', 'put', 'patch', 'delete', 'head', 'options']],
]);

function isRequest(call) {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) {
    return callee.text === 'fetch';
  }
  return ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && !!REQUESTS.get(callee.expression.text)?.includes(callee.name.text);
}

function isFunctionValue(node) {
  return !!node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));
}

function namedFunction(node) {
  const isDeclaration = ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isAccessor(node);
  if ((isDeclaration && node.body) || ts.isClassDeclaration(node)) {
    return { name: node.name, body: node, statement: node };
  }
  if (ts.isVariableDeclaration(node) && isFunctionValue(node.initializer) && ts.isVariableStatement(node.parent.parent) && node.parent.declarations[0] === node) {
    return { name: node.name, body: node.initializer, statement: node.parent.parent };
  }
  if (ts.isPropertyDeclaration(node) && ts.isClassDeclaration(node.parent) && node.initializer && ts.isArrowFunction(node.initializer)) {
    return { name: node.name, body: node.initializer, statement: node };
  }
  if (ts.isPropertyAssignment(node) && isFunctionValue(node.initializer) && ts.isBlock(node.initializer.body)) {
    return { name: node.name, body: node.initializer, statement: node };
  }
  return undefined;
}

function holdsFunction(value) {
  if (!value) {
    return false;
  }
  if (ts.isCallExpression(value)) {
    return isFunctionValue(ts.skipParentheses(value.expression)) || value.arguments.some((argument) => isFunctionValue(argument) || (ts.isCallExpression(argument) && holdsFunction(argument)));
  }
  return isFunctionValue(value) || ts.isClassExpression(value);
}

function isNamedFunction(node) {
  if (ts.isMethodDeclaration(node) || ts.isAccessor(node) || ts.isConstructorDeclaration(node)) {
    return !!node.body;
  }
  if (ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node) || ts.isPropertyAssignment(node)) {
    return holdsFunction(node.initializer);
  }
  return ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isClassLike(node);
}

function isEvent(node) {
  if (ts.isCallExpression(node)) {
    return true;
  }
  return ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && isFunctionValue(node.right);
}

function answersIn(source, text) {
  const answers = [];
  const names = new Set();
  const events = new Set();
  const visit = (node, insideRequest) => {
    if (isNamedFunction(node)) {
      const name = ts.isConstructorDeclaration(node) ? node.getChildren(source).find((child) => child.kind === ts.SyntaxKind.ConstructorKeyword) : node.name;
      if (name) {
        names.add(name.getStart(source));
      }
    } else if (isEvent(node)) {
      events.add(node.getStart(source));
    }
    const inRequest = insideRequest || (ts.isCallExpression(node) && isRequest(node));
    const found = inRequest ? undefined : namedFunction(node);
    if (found?.name && (ts.isIdentifier(found.name) || ts.isPrivateIdentifier(found.name))) {
      const start = found.statement.getStart(source);
      const isFirstOnLine = text.slice(text.lastIndexOf('\n', start - 1) + 1, start).trim() === '';
      if (isFirstOnLine) {
        const nameAt = source.getLineAndCharacterOfPosition(found.name.getStart(source));
        answers.push({ name: found.name.text, line: nameAt.line, column: nameAt.character, endLine: source.getLineAndCharacterOfPosition(found.body.end).line });
      }
    }
    ts.forEachChild(node, (child) => visit(child, inRequest));
  };
  visit(source, false);
  const isName = (symbol) => {
    const at = source.getPositionOfLineAndCharacter(symbol.nameLine, symbol.nameStartCol);
    return (symbol.ruleId.startsWith('ts-') ? names : events).has(at);
  };
  return { answers, isName };
}

function answerFor(file, languageForPath) {
  return fs.statSync(file).size > MAX_FILE_BYTES ? { file, skipped: '檔案太大' } : answerForText(file, fs.readFileSync(file, 'utf8'), languageForPath);
}

function answerForText(file, text, languageForPath) {
  const kind = /\.tsx$/.test(file) ? ts.ScriptKind.TSX : /ts$/.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JSX;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  if (source.parseDiagnostics.length || text.includes('\uFFFD')) {
    return { file, skipped: '語法錯誤或不是 UTF-8' };
  }
  return { file, text, languageId: languageForPath(file, text), ...answersIn(source, text) };
}

export const typescript = {
  id: 'typescript',
  label: 'TypeScript／JavaScript',
  defaultDirs: async () => ['src', 'test', 'node_modules'].map((d) => path.join(ROOT, d)),
  filesIn: (dirs) => filesUnder(dirs, (file) => FILE_RE.test(file)),
  answerFor,
  answerForText,
};
