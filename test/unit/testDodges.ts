import * as ts from 'typescript';
import { SourceFile, visit, where } from './projectSource';

const SUITE = new Set(['describe', 'context', 'it', 'specify']);
const TEST = new Set(['it', 'specify']);
const HOOK = new Set(['before', 'beforeEach', 'after', 'afterEach']);
const SKIPPED_SUITE = new Set(['xdescribe', 'xcontext', 'xit', 'xspecify']);
const GLOBAL = new Set(['globalThis', 'global']);
const RUN_ONLY_SOME = new Set(['grep', 'fgrep', 'invert']);
const RUN_AGAIN = 'retries';

export interface Dodge {
  at: string;
  what: string;
}

function bare(node: ts.Node): ts.Node {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) {
    node = node.expression;
  }
  return node;
}

function memberOf(node: ts.Node): { owner: ts.Node; name: string } | undefined {
  if (ts.isPropertyAccessExpression(node)) {
    return { owner: bare(node.expression), name: node.name.text };
  }
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    return { owner: bare(node.expression), name: node.argumentExpression.text };
  }
  return undefined;
}

function functionOwningThis(node: ts.Node): ts.Node {
  let owner = node.parent;
  while (owner.parent && (ts.isArrowFunction(owner) || !(ts.isFunctionLike(owner) || ts.isClassLike(owner)))) {
    owner = owner.parent;
  }
  return owner;
}

function declaredValues(file: SourceFile): Map<string, ts.Node | undefined> {
  const out = new Map<string, ts.Node | undefined>();
  visit(file.ast, (n) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) {
      out.set(n.name.text, n.initializer && bare(n.initializer));
    } else if ((ts.isFunctionDeclaration(n) || ts.isParameter(n) || ts.isClassDeclaration(n)) && n.name && ts.isIdentifier(n.name)) {
      out.set(n.name.text, undefined);
    }
  });
  return out;
}

export function dodgedTestsIn(file: SourceFile): Dodge[] {
  const declared = declaredValues(file);
  const found: Dodge[] = [];
  const add = (node: ts.Node, what: string) => found.push({ at: where(file, node.getStart()), what });

  const mochaName = (node: ts.Node): string | undefined => {
    const member = memberOf(node);
    if (member) {
      return ts.isIdentifier(member.owner) && GLOBAL.has(member.owner.text) ? member.name : undefined;
    }
    return ts.isIdentifier(node) && !declared.has(node.text) ? node.text : undefined;
  };
  const isSuite = (node: ts.Node) => SUITE.has(mochaName(node) ?? '');

  const isMochaCallback = (fn: ts.Node): boolean => {
    const call = fn.parent && ts.isCallExpression(fn.parent) && fn.parent.arguments.includes(fn as ts.Expression) ? bare(fn.parent.expression) : undefined;
    const name = call && (mochaName(call) ?? (memberOf(call) && isSuite(memberOf(call)!.owner) ? 'it' : undefined));
    return !!name && (SUITE.has(name) || HOOK.has(name));
  };
  const isMochaThis = (node: ts.Node): boolean => {
    if (node.kind !== ts.SyntaxKind.ThisKeyword) {
      const value = ts.isIdentifier(node) ? declared.get(node.text) : undefined;
      return value?.kind === ts.SyntaxKind.ThisKeyword && isMochaThis(value);
    }
    const fn = functionOwningThis(node);
    return isMochaCallback(fn) || (ts.isFunctionLike(fn) && fn.parameters.some((p) => p.name.getText() === 'this' && /\bMocha\b|\bContext\b/.test(p.type?.getText() ?? '')));
  };
  const isRunner = (node: ts.Node): boolean => {
    const value = ts.isIdentifier(node) ? (declared.get(node.text) ?? node) : node;
    return ts.isNewExpression(value) && /(?:^|\.)Mocha$/.test(value.expression.getText());
  };
  const isTestOrContext = (node: ts.Node): boolean => {
    if (isMochaThis(node) || isRunner(node)) {
      return true;
    }
    const value = ts.isIdentifier(node) ? declared.get(node.text) : node;
    if (!value) {
      return false;
    }
    const target = ts.isCallExpression(value) ? bare(value.expression) : value;
    if (ts.isCallExpression(value) && (isSuite(target) || HOOK.has(mochaName(target) ?? ''))) {
      return true;
    }
    const member = memberOf(target);
    return !!member && (['test', 'currentTest', 'runnable', 'timeout', 'slow', RUN_AGAIN].includes(member.name) || isSuite(member.owner)) && (isTestOrContext(member.owner) || isSuite(member.owner));
  };

  visit(file.ast, (n) => {
    const member = memberOf(n);
    if (member) {
      const { owner, name } = member;
      if ((name === 'skip' || name === 'only') && isSuite(owner)) {
        add(n, name === 'only' ? '只跑這一個' : '略過整個測試');
      } else if (name === 'skip' && isMochaThis(owner)) {
        add(n, '測試中途略過');
      } else if (name === RUN_AGAIN && isTestOrContext(owner)) {
        add(n, '失敗重跑');
      } else if (RUN_ONLY_SOME.has(name) && isRunner(owner)) {
        add(n, '只跑符合關鍵字的測試');
      }
    } else if (ts.isBindingElement(n) && ts.isVariableDeclaration(n.parent.parent) && n.parent.parent.initializer) {
      const name = (n.propertyName ?? n.name).getText();
      const from = bare(n.parent.parent.initializer);
      if (['skip', 'only', RUN_AGAIN].includes(name) && (isSuite(from) || isMochaThis(from))) {
        add(n, '略過整個測試');
      }
    } else if (ts.isIdentifier(n) && SKIPPED_SUITE.has(n.text) && !declared.has(n.text) && !ts.isPropertyAccessExpression(n.parent) && !ts.isPropertyAssignment(n.parent)) {
      add(n, '略過整個測試');
    } else if (ts.isNewExpression(n)) {
      if (/(?:^|\.)Pending$/.test(n.expression.getText())) {
        add(n, '測試中途略過');
      }
      const options = isRunner(n) && n.arguments?.[0];
      if (options && ts.isObjectLiteralExpression(options)) {
        options.properties.filter((p) => RUN_ONLY_SOME.has(p.name?.getText() ?? '') || p.name?.getText() === RUN_AGAIN).forEach((p) => add(p, p.name!.getText() === RUN_AGAIN ? '失敗重跑' : '只跑符合關鍵字的測試'));
      }
    } else if (ts.isCallExpression(n) && TEST.has(mochaName(bare(n.expression)) ?? '')) {
      const body = n.arguments[1];
      if (!body || n.arguments.some(ts.isSpreadElement) || ts.isVoidExpression(body) || ['undefined', 'null'].includes(body.getText())) {
        add(n, '只有名稱沒有內容');
      }
    }
  });
  return found;
}

export function dodgesInSettings(settings: { files: string[]; manifest: string; workflows: string[] }): string[] {
  const manifest = JSON.parse(settings.manifest) as { mocha?: unknown; scripts: Record<string, string> };
  const problems = settings.files.filter((f) => /(?:^|\/)\.mocharc\./.test(f)).map((f) => `${f} 可以略過或重跑測試`);
  if (manifest.mocha) {
    problems.push('package.json 的 mocha 欄位可以略過或重跑測試');
  }
  for (const [name, command] of Object.entries(manifest.scripts)) {
    if (/\bmocha\b/.test(command)) {
      if (/\s(?:--(?:retries|grep|fgrep|invert|exclude|ignore|config)|-[gfi])\b/.test(command)) {
        problems.push(`package.json 的 ${name} 帶有略過或重跑測試的參數`);
      }
      if (!command.includes('--forbid-only') || !command.includes('out/test/unit/**/*.test.js')) {
        problems.push(`package.json 的 ${name} 要加上 --forbid-only，並執行所有單元測試`);
      }
    }
  }
  for (const text of settings.workflows) {
    const found = /continue-on-error:\s*true|MOCHA_GREP|\|\|\s*(?:true|:)(?!\S)|if:\s*(?:false|\$\{\{\s*false)|\bretry\b/i.exec(text);
    if (found) {
      problems.push(`CI 設定的「${found[0]}」會讓失敗的測試也算通過`);
    }
  }
  return problems;
}
