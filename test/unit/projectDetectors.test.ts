import * as assert from 'assert';
import { fileWritesIn, helperFunctionsIn, personalDataIn, plainCommandArgsIn, runtimeImportsOf, swallowedErrorsIn, textDecodingIn } from './projectDetectors';
import { parseText, SourceFile } from './projectSource';

const file = (text: string, rel = 'src/util/sample.ts') => parseText(rel, text);

function assertDetects(find: (f: SourceFile) => unknown[], cases: { caught: string[]; allowed: string[] }): void {
  assert.deepStrictEqual(cases.caught.filter((text) => find(file(text)).length === 0), [], '應該抓到');
  assert.deepStrictEqual(cases.allowed.filter((text) => find(file(text)).length > 0), [], '不應該擋下');
}

const slash = '/';

describe('專案規則的判斷方式', () => {
  it('個人路徑與私人信箱：不分大小寫、支援中文使用者名稱；網址、專案內的資料夾與公用帳號不算', () => {
    const windows = ['C:', 'Users'].join('\\');
    const caught = [`${windows.toLowerCase()}\\alice\\secret`, `${windows}\\王小明\\proj`, `${slash}Users/alice/code`, `file:///${'Users'}/alice/code`, `${slash}c/Users/alice`, `${slash}home/alice/code`, `alice@${'GMAIL'}.COM`];
    const allowed = ['app/views/home/index.html', 'https://example.com/Users/profile', '/home/user/project', '/home/runner/work/repo', '/Users/Shared/data', `${windows}\\Public\\x`, `${windows}\\<name>`, 'alice@example.com'];
    assert.deepStrictEqual(caught.filter((t) => !personalDataIn(t).length), []);
    assert.deepStrictEqual(allowed.filter((t) => personalDataIn(t).length), []);
  });

  it('執行期引用：動態引用也算，只引用型別的不算', () => {
    const imports = (text: string) => runtimeImportsOf(file(text)).join();
    for (const text of [`import * as v from 'vscode';`, `const v = require('vscode');`, `async function f() { await import('vscode'); }`, `import v = require('vscode');`, `export * from 'vscode';`, `import 'vscode';`, `import { type A, b } from 'vscode';`]) {
      assert.strictEqual(imports(text), 'vscode', text);
    }
    for (const text of [`import type * as v from 'vscode';`, `import { type A } from 'vscode';`, `export type { A } from 'vscode';`, `export { type A } from 'vscode';`]) {
      assert.strictEqual(imports(text), '', text);
    }
  });

  it('直接寫檔：同步寫法、用寫入模式開檔也算；自己的方法與唯讀開檔不算', () => {
    assertDetects(fileWritesIn, {
      caught: [`fs.writeFileSync(p, 'x');`, `fs.appendFileSync(p, 'x');`, `await fs.writeFile(p, 'x');`, `const h = await fs.open(p, 'w');`, `fs.openSync(p, 'a');`, `fs.copyFileSync(a, b);`, `vscode.workspace.fs.writeFile(u, b);`],
      allowed: [`this.writeFile('key', 'value');`, `const h = await fs.open(p, 'r');`, `fs.readFileSync(p);`],
    });
  });

  it('自行解碼：指定編碼的讀檔、toString 與 TextDecoder 都算；讀原始位元組不算', () => {
    assertDetects(textDecodingIn, {
      caught: [`(await fs.readFile(p)).toString('utf8');`, `await handle.readFile('utf8');`, `new globalThis.TextDecoder();`, `fs.readFileSync(p, 'utf8');`, `fs.readFile(p, { encoding: 'utf8' });`],
      allowed: [`fs.readFile(p, { signal: ac.signal });`, `fs.readFile(p);`, `n.toString(16);`, `id.toString('hex');`],
    });
  });

  it('吞掉錯誤：空的 catch、什麼都不做的處理函式都算；失敗時轉成 undefined 再判斷的不算', () => {
    assertDetects(swallowedErrorsIn, {
      caught: [`try { await foo(); } catch {}`, `void p.catch(() => void 0);`, `void p.catch((_e: unknown) => {});`, `p.catch(function () {});`, `await p.catch(() => undefined);`, `void p.then(done, () => undefined);`],
      allowed: [`const st = await fs.stat(p).catch(() => undefined);`, `try { await foo(); } catch (err) { report(err); }`, `void p.catch(report);`],
    });
  });

  it('指令參數：具名函式、聯集型別也會檢查', () => {
    assertDetects(plainCommandArgsIn, {
      caught: [
        `reg('a', (x: string) => x);`,
        `function onRun(x: number) {}\nvscode.commands.registerCommand('a', onRun);`,
        `const onRun = (x?: boolean) => x;\nregisterCommand('a', onRun);`,
        `reg('a', (mode: 'file' | 'workspaceState') => mode);`,
        `reg('a', (x: undefined | string[]) => x);`,
      ],
      allowed: [`reg('a', (x: unknown) => x);`, `reg('a', (node?: TreeNode) => node);`, `reg('a', () => 1);`],
    });
  });

  it('相同的工具函式：箭頭函式也比對；用到不同常數或不同引用時不算相同', () => {
    const body = `{ const parts = text.split(':').filter(Boolean); return parts.slice(0, LIMIT).join(':'); }`;
    const keys = (...texts: string[]) => new Set(texts.flatMap((t) => helperFunctionsIn(file(t)).map((f) => f.key))).size;
    const same = [`const LIMIT = 3;\nfunction a(text: string) ${body}`, `const LIMIT = 3;\nconst b = (text: string) => ${body};`];
    assert.strictEqual(keys(...same), 1);
    assert.strictEqual(keys(same[0], same[0].replace('LIMIT = 3', 'LIMIT = 5')), 2);
    assert.strictEqual(keys(`import { LIMIT } from 'a';\nfunction a(text: string) ${body}`, `import { LIMIT } from 'b';\nfunction a(text: string) ${body}`), 2);
  });
});
