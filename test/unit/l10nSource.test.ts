import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

const ROOT = path.resolve(__dirname, '../../..');
/** 各語言翻譯檔的鍵集合彼此一致由 manifest.test.ts 檢查；這裡用繁中當基準，比對程式裡實際用到的字串。 */
const l10nBase = JSON.parse(fs.readFileSync(path.join(ROOT, 'l10n/bundle.l10n.zh-tw.json'), 'utf8')) as Record<string, string>;

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? sourceFiles(p) : e.name.endsWith('.ts') ? [p] : [];
  });
}

/** 收集 src 裡所有 `l10n.t(...)` 的第一個參數；不是字串常值的呼叫另外列出（翻譯檔對不到它）。 */
function collectMessages(): { messages: Map<string, string>; nonLiteral: string[] } {
  const messages = new Map<string, string>();
  const nonLiteral: string[] = [];
  for (const file of sourceFiles(path.join(ROOT, 'src'))) {
    const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true);
    const where = (n: ts.Node) => `${path.relative(ROOT, file).replace(/\\/g, '/')}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
    /** `l10n` 或 `xxx.l10n`（直接看語法樹，跨行或中間有註解也認得）。 */
    const isL10n = (n: ts.Expression) =>
      (ts.isIdentifier(n) && n.text === 'l10n') || (ts.isPropertyAccessExpression(n) && n.name.text === 'l10n');
    const visit = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 't' &&
        isL10n(node.expression.expression)
      ) {
        const first = node.arguments[0];
        if (first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) {
          if (!messages.has(first.text)) {
            messages.set(first.text, where(first));
          }
        } else {
          nonLiteral.push(where(node));
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { messages, nonLiteral };
}

describe('程式裡的介面字串與 l10n 翻譯檔一致', () => {
  const { messages, nonLiteral } = collectMessages();

  it('找得到程式裡的介面字串', () => {
    // 防呆：解析方式壞掉時，下面兩項會因為什麼都沒收集到而誤判通過
    assert.ok(messages.size > 100, `只找到 ${messages.size} 個字串`);
  });

  it('l10n.t 的第一個參數都是字串常值', () => {
    assert.deepStrictEqual(nonLiteral, [], '這些呼叫的字串不是常值，翻譯檔對不到：');
  });

  it('程式裡的每個字串都有翻譯', () => {
    const missing = [...messages].filter(([m]) => !Object.hasOwn(l10nBase, m)).map(([m, at]) => `${at}  ${m}`);
    assert.deepStrictEqual(missing, [], 'l10n/bundle.l10n.*.json 缺少這些字串的翻譯：');
  });

  it('翻譯檔裡沒有程式已經不用的字串', () => {
    const unused = Object.keys(l10nBase).filter((k) => !messages.has(k));
    assert.deepStrictEqual(unused, [], 'l10n/bundle.l10n.*.json 有程式已經不用的字串：');
  });
});
