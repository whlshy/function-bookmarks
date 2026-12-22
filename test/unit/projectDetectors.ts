import * as ts from 'typescript';
import { resolveImport, SourceFile, visit, where } from './projectSource';

const NOT_PERSONAL = ['public', 'shared', 'default', 'user', 'username', 'runner', 'vscode', 'node', 'you', 'me', 'name', 'u', 'x', 'example'];
const NAME = `(?!(?:${NOT_PERSONAL.join('|')})(?![\\p{L}\\p{N}_-]))[\\p{L}\\p{N}_][\\p{L}\\p{N}_.-]*`;
const PATH_START = '(?<![\\p{L}\\p{N}_.-])';
const PERSONAL = new RegExp(
  [
    `[a-z]:[\\\\/]+Users[\\\\/]+${NAME}`,
    `${PATH_START}(?:(?:\\/mnt)?\\/[a-z])?\\/Users\\/${NAME}`,
    `${PATH_START}\\/home\\/${NAME}`,
    '[\\w.+-]+@(?:gmail|hotmail|outlook|yahoo|icloud|proton|live|qq|163)\\.[a-z.]+',
  ].join('|'),
  'giu',
);

export function personalDataIn(text: string): string[] {
  return [...text.matchAll(PERSONAL)].map((m) => m[0]);
}

function isTypeOnly(s: ts.ImportDeclaration | ts.ExportDeclaration): boolean {
  if (ts.isExportDeclaration(s)) {
    return s.isTypeOnly || (!!s.exportClause && ts.isNamedExports(s.exportClause) && s.exportClause.elements.length > 0 && s.exportClause.elements.every((e) => e.isTypeOnly));
  }
  const clause = s.importClause;
  const named = clause?.namedBindings;
  return !!clause && (clause.isTypeOnly || (!clause.name && !!named && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly)));
}

export function runtimeImportsOf(file: SourceFile): string[] {
  const out: string[] = [];
  const add = (node: ts.Node | undefined) => {
    if (node && ts.isStringLiteralLike(node)) {
      out.push(node.text);
    }
  };
  visit(file.ast, (n) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && !isTypeOnly(n)) {
      add(n.moduleSpecifier);
    } else if (ts.isImportEqualsDeclaration(n) && !n.isTypeOnly && ts.isExternalModuleReference(n.moduleReference)) {
      add(n.moduleReference.expression);
    } else if (ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || n.expression.getText() === 'require')) {
      add(n.arguments[0]);
    }
  });
  return out;
}

function calls(file: SourceFile, matches: (callee: string, call: ts.CallExpression) => boolean): ts.CallExpression[] {
  const out: ts.CallExpression[] = [];
  visit(file.ast, (n) => {
    if (ts.isCallExpression(n) && matches(n.expression.getText(), n)) {
      out.push(n);
    }
  });
  return out;
}

const textOf = (node: ts.Node | undefined) => (node && ts.isStringLiteralLike(node) ? node.text : undefined);

export function fileWritesIn(file: SourceFile): string[] {
  return calls(file, (callee, call) => {
    if (/^this\.\w+$/.test(callee)) {
      return false;
    }
    return /(?:^|\.)(?:(?:writeFile|appendFile|copyFile)(?:Sync)?|createWriteStream)$/.test(callee) || (/(?:^|\.)open(?:Sync)?$/.test(callee) && /^(?:[wa]|r\+)/.test(textOf(call.arguments[1]) ?? ''));
  }).map((c) => where(file, c.getStart()));
}

function givesEncoding(node: ts.Node | undefined): boolean {
  return textOf(node) !== undefined || (!!node && ts.isObjectLiteralExpression(node) && node.properties.some((p) => p.name?.getText() === 'encoding'));
}

export function textDecodingIn(file: SourceFile): string[] {
  const found = calls(file, (callee, call) => {
    if (/(?:^|\.)readFile(?:Sync)?$/.test(callee)) {
      return givesEncoding(call.arguments[1]) || (call.arguments.length === 1 && /^(?:utf|latin|ascii|binary)/i.test(textOf(call.arguments[0]) ?? '')) || (call.arguments.length === 1 && ts.isObjectLiteralExpression(call.arguments[0]) && givesEncoding(call.arguments[0]));
    }
    return callee.endsWith('.toString') && /^(?:utf|latin|ascii|ucs)/i.test(textOf(call.arguments[0]) ?? '');
  }).map((c) => c.getStart());
  visit(file.ast, (n) => {
    if (ts.isNewExpression(n) && /(?:^|\.)TextDecoder$/.test(n.expression.getText())) {
      found.push(n.getStart());
    }
  });
  return found.map((pos) => where(file, pos));
}

function doesNothing(handler: ts.Node | undefined): boolean {
  if (!handler || !(ts.isArrowFunction(handler) || ts.isFunctionExpression(handler))) {
    return false;
  }
  if (ts.isBlock(handler.body)) {
    return handler.body.statements.length === 0;
  }
  return ts.isVoidExpression(handler.body) || ['undefined', 'null'].includes(handler.body.getText());
}

function resultIsIgnored(call: ts.CallExpression): boolean {
  let node: ts.Node = call.parent;
  while (ts.isAwaitExpression(node) || ts.isVoidExpression(node) || ts.isParenthesizedExpression(node)) {
    node = node.parent;
  }
  if (ts.isPropertyAccessExpression(node) && ts.isCallExpression(node.parent) && ['then', 'finally'].includes(node.name.text)) {
    return resultIsIgnored(node.parent);
  }
  return ts.isExpressionStatement(node) || ts.isVoidExpression(call.parent);
}

export function swallowedErrorsIn(file: SourceFile): string[] {
  const found = calls(file, (callee, call) => {
    const handler = callee.endsWith('.catch') ? call.arguments[0] : callee.endsWith('.then') ? call.arguments[1] : undefined;
    return doesNothing(handler) && resultIsIgnored(call);
  }).map((c) => c.expression.end);
  visit(file.ast, (n) => {
    if (ts.isCatchClause(n) && n.block.statements.length === 0) {
      found.push(n.getStart());
    }
  });
  return found.map((pos) => where(file, pos));
}

function isPlainValue(type: ts.TypeNode | undefined): boolean {
  if (!type) {
    return false;
  }
  if (ts.isUnionTypeNode(type)) {
    return type.types.some(isPlainValue);
  }
  if (ts.isParenthesizedTypeNode(type)) {
    return isPlainValue(type.type);
  }
  if (ts.isArrayTypeNode(type)) {
    return isPlainValue(type.elementType);
  }
  return (
    [ts.SyntaxKind.StringKeyword, ts.SyntaxKind.NumberKeyword, ts.SyntaxKind.BooleanKeyword].includes(type.kind) ||
    (ts.isLiteralTypeNode(type) && type.literal.kind !== ts.SyntaxKind.NullKeyword)
  );
}

function localFunction(file: SourceFile, name: string): ts.SignatureDeclaration | undefined {
  let found: ts.SignatureDeclaration | undefined;
  visit(file.ast, (n) => {
    if (ts.isFunctionDeclaration(n) && n.name?.text === name) {
      found = n;
    } else if (ts.isVariableDeclaration(n) && n.name.getText() === name && n.initializer && ts.isArrowFunction(n.initializer)) {
      found = n.initializer;
    }
  });
  return found;
}

export function plainCommandArgsIn(file: SourceFile): string[] {
  return calls(file, (callee) => callee === 'reg' || /(?:^|\.)registerCommand$/.test(callee)).flatMap((call) => {
    const handler = call.arguments[1];
    const fn = !handler ? undefined : ts.isIdentifier(handler) ? localFunction(file, handler.text) : ts.isArrowFunction(handler) || ts.isFunctionExpression(handler) ? handler : undefined;
    return (fn?.parameters ?? []).filter((p) => isPlainValue(p.type)).map((p) => `${where(file, p.getStart())} ${call.arguments[0].getText()} 的 ${p.getText()}`);
  });
}

const squeeze = (node: ts.Node) => node.getText().replace(/\s+/g, ' ');

function topLevelNames(file: SourceFile): Map<string, string> {
  const out = new Map<string, string>();
  for (const s of file.ast.statements) {
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)) {
      const from = resolveImport(file.rel, s.moduleSpecifier.text) ?? s.moduleSpecifier.text;
      const named = s.importClause?.namedBindings;
      if (named && ts.isNamedImports(named)) {
        named.elements.forEach((e) => out.set(e.name.text, `${from}#${(e.propertyName ?? e.name).text}`));
      } else if (named) {
        out.set(named.name.text, from);
      }
    } else if (ts.isFunctionDeclaration(s) && s.name) {
      out.set(s.name.text, squeeze(s));
    } else if (ts.isVariableStatement(s)) {
      s.declarationList.declarations.forEach((d) => out.set(d.name.getText(), squeeze(d)));
    }
  }
  return out;
}

export function helperFunctionsIn(file: SourceFile): { key: string; at: string }[] {
  const names = topLevelNames(file);
  const out: { key: string; at: string }[] = [];
  const add = (name: string, fn: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression) => {
    if (!fn.body || fn.body.getText().length < 60) {
      return;
    }
    const uses = new Set<string>();
    visit(fn.body, (n) => {
      const used = ts.isIdentifier(n) && n.text !== name ? names.get(n.text) : undefined;
      if (used) {
        uses.add(used);
      }
    });
    const parameters = fn.parameters.map((p) => `${p.name.getText()}: ${p.type?.getText()}`).join();
    out.push({ key: [parameters, squeeze(fn.body), ...[...uses].sort()].join('|'), at: `${where(file, fn.getStart())} ${name}` });
  };
  for (const s of file.ast.statements) {
    if (ts.isFunctionDeclaration(s)) {
      add(s.name?.text ?? '', s);
    } else if (ts.isVariableStatement(s)) {
      s.declarationList.declarations.forEach((d) => d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)) && add(d.name.getText(), d.initializer));
    }
  }
  return out;
}
