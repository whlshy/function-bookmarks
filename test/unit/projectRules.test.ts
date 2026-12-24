import * as assert from 'assert';
import * as ts from 'typescript';
import { fileWritesIn, helperFunctionsIn, personalDataIn, plainCommandArgsIn, runtimeImportsOf, swallowedErrorsIn, textDecodingIn } from './projectDetectors';
import { commentsOf, files, parse, readText, resolveImport, SourceFile, sources, visit } from './projectSource';
import { dodgedTestsIn, dodgesInSettings } from './testDodges';

const MAX_FUNCTION_LINES = 90;

const LONG_FUNCTIONS: Record<string, number> = {
  'src/bookmarks/extras.ts#resolveForWrite': 93,
  'src/detection/mask/astro.ts#maskFrontmatter': 136,
  'src/detection/mask/cFamily.ts#maskCFamilyInto': 169,
  'src/detection/mask/fsharp.ts#maskFsharp': 220,
  'src/detection/mask/groovy.ts#maskGroovy': 222,
  'src/detection/mask/julia.ts#maskJulia': 132,
  'src/detection/mask/matlab.ts#maskMatlab': 114,
  'src/detection/mask/perl.ts#maskPerl': 160,
  'src/detection/mask/terraform.ts#maskTerraform': 125,
  'src/detection/mask/vb.ts#maskVb': 107,
  'src/extension.ts#activate': 120,
  'src/git/branchCommands.ts#cleanBranchRecords': 91,
  'src/share/exporter.ts#exportBookmarks': 109,
  'src/storage/merge3way.ts#mergeThreeWay': 142,
  'src/symbols/favorites.ts#resolveAll': 110,
  'src/views/gutter.ts#render': 143,
};

const MAY_WRITE_FILES: Record<string, string> = {
  'src/ai/skillSetup.ts': '安裝 AI 技能檔',
  'src/cli/project.ts': '寫入 .git/info/exclude',
  'src/core/atomicWrite.ts': '安全寫入本身',
  'src/core/fileLock.ts': '暫存資料夾裡的鎖檔',
  'src/share/exporter.ts': '使用者選的匯出檔',
  'src/storage/gitExcludeFs.ts': '寫入 .git/info/exclude',
  'src/storage/store.ts': '遠端工作區的書籤檔（沒有本機路徑可用安全寫入）',
  'src/views/noteEditor.ts': '備註的暫存檔',
};

const MAY_DECODE_TEXT: Record<string, string> = {
  'src/ai/skillSetup.ts': '套件自己的技能範本',
  'src/cli/project.ts': '書籤檔',
  'src/app/localePrompt.ts': '套件自己的語系檔',
  'src/core/encoding.ts': '共用的解碼函式本身',
  'src/share/importer.ts': '匯入的 JSON',
  'src/storage/gitExcludeFs.ts': '.git/info/exclude',
  'src/storage/store.ts': '書籤檔',
  'src/util/nodeFiles.ts': 'git 與設定檔',
};

const MAY_DODGE_TESTS: { rel: string; what: string; reason: string }[] = [
  { rel: 'test/unit/atomicWrite.test.ts', what: '測試中途略過', reason: 'Windows 帳號沒有建立符號連結的權限時，無法準備測試資料' },
  { rel: 'test/integration/mochaRunner.ts', what: '只跑符合關鍵字的測試', reason: '開發時用 npm run test:vscode -- 關鍵字，只跑一部分' },
];

const MAX_SWALLOWED_ERRORS = 31;

function functionsOf(file: SourceFile): { name: string; node: ts.FunctionLikeDeclaration }[] {
  const out: { name: string; node: ts.FunctionLikeDeclaration }[] = [];
  visit(file.ast, (n) => {
    if (!ts.isFunctionLike(n) || !(n as ts.FunctionLikeDeclaration).body) {
      return;
    }
    const node = n as ts.FunctionLikeDeclaration;
    const holder = node.parent;
    const name = node.name ?? ((ts.isVariableDeclaration(holder) || ts.isPropertyAssignment(holder)) ? holder.name : undefined);
    out.push({ name: name?.getText() ?? (ts.isConstructorDeclaration(node) ? 'constructor' : '匿名函式'), node });
  });
  return out;
}

function report(problems: string[], fix: string): void {
  assert.deepStrictEqual(problems, [], `${fix}\n${problems.map((p) => `  ${p}`).join('\n')}`);
}

function reportUnlisted(find: (file: SourceFile) => string[], listed: Record<string, string>, fix: string, listName: string): void {
  const found = sources().flatMap((f) => find(f).map((at) => ({ rel: f.rel, at })));
  report(found.filter((x) => !(x.rel in listed)).map((x) => x.at), `${fix}把檔案與理由加進 ${listName}。`);
  report(Object.keys(listed).filter((rel) => !found.some((x) => x.rel === rel)), `這些檔案已經用不到例外了，請從 ${listName} 移除。`);
}

describe('專案規則', function () {
  this.timeout(60_000);

  it('程式碼不寫註解', () => {
    const allowed = /^(?:\/\*\s*eslint-|\/\/\s*eslint-|\/\/\s*@ts-expect-error|\/\/\/\s*<reference)/;
    const code = files(/^(?!test\/fixtures\/).*\.(?:ts|mjs|cjs|js)$/).map(parse);
    report(
      code.flatMap((f) => commentsOf(f).filter((c) => !allowed.test(c.text)).map((c) => `${c.at} ${c.text.slice(0, 60)}`)),
      '請刪掉註解，把意思寫進函式與變數名稱。原因寫在 commit 訊息或看板卡片。',
    );
  });

  it('檔案裡沒有個人路徑與私人信箱', () => {
    report(
      files(/\.(?:ts|mjs|cjs|js|json|md|yml|svg|html|css|txt|py|sh)$|^\.[\w.]+$/).flatMap((f) => personalDataIn(readText(f)).map((found) => `${f} ${found}`)),
      '請改用相對路徑、環境變數或 example.com 之類的假資料。',
    );
  });

  it('偵測引擎、共用核心與命令列工具都不會用到 vscode', () => {
    const problems: string[] = [];
    for (const start of files(/^src\/(?:cli|core|detection)\/.*\.ts$/)) {
      const seen = new Set<string>();
      const follow = (rel: string, trail: string[]) => {
        if (seen.has(rel)) {
          return;
        }
        seen.add(rel);
        for (const specifier of runtimeImportsOf(parse(rel))) {
          if (specifier === 'vscode') {
            problems.push([...trail, rel].join(' → '));
          }
          const next = resolveImport(rel, specifier);
          if (next) {
            follow(next, [...trail, rel]);
          }
        }
      };
      follow(start, []);
    }
    report(problems, '命令列工具在編輯器外執行，載入 vscode 會直接失敗。請把需要 vscode 的部分留在呼叫端，或把純邏輯搬到不引用 vscode 的檔案。');
  });

  it('檔案之間沒有循環引用', () => {
    const state = new Map<string, 'open' | 'done'>();
    const problems: string[] = [];
    const go = (rel: string, trail: string[]) => {
      if (state.get(rel) === 'done') {
        return;
      }
      if (state.get(rel) === 'open') {
        problems.push([...trail.slice(trail.indexOf(rel)), rel].join(' → '));
        return;
      }
      state.set(rel, 'open');
      for (const specifier of runtimeImportsOf(parse(rel))) {
        const next = resolveImport(rel, specifier);
        if (next) {
          go(next, [...trail, rel]);
        }
      }
      state.set(rel, 'done');
    };
    sources().forEach((f) => go(f.rel, []));
    report(problems, '請把兩邊都要用的部分搬到第三個檔案。');
  });

  it('只有指定的檔案可以直接寫檔', () => {
    reportUnlisted(
      fileWritesIn,
      MAY_WRITE_FILES,
      '書籤檔請用 src/core/atomicWrite.ts 的 atomicWriteFile，寫到一半中斷才不會留下壞檔。確定要直接寫時，',
      'MAY_WRITE_FILES',
    );
  });

  it('不靠略過測試、只跑單一測試或失敗重跑來躲掉問題', () => {
    const unused = [...MAY_DODGE_TESTS];
    const problems = files(/^test\/(?!fixtures\/).*\.ts$/)
      .map(parse)
      .flatMap((f) => dodgedTestsIn(f).map((d) => ({ rel: f.rel, ...d })))
      .filter((d) => {
        const allowed = unused.findIndex((m) => m.rel === d.rel && m.what === d.what);
        return allowed < 0 || !unused.splice(allowed, 1).length;
      });
    report(
      [...problems.map((d) => `${d.at} ${d.what}`), ...dodgesInSettings({ files: files(/./), manifest: readText('package.json'), workflows: files(/^\.github\/workflows\//).map(readText) })],
      '是 bug 就修，測試偶爾失敗也要找出原因（見 AGENTS.md）。只有環境無法準備測試資料時，才由維護者同意後加進 MAY_DODGE_TESTS。',
    );
    report(unused.map((m) => `${m.rel} ${m.what}`), '這些例外已經用不到了，請從 MAY_DODGE_TESTS 移除。');
  });

  it('讀取使用者的原始碼要走共用的解碼函式', () => {
    reportUnlisted(
      textDecodingIn,
      MAY_DECODE_TEXT,
      '直接當成 UTF-8 讀，遇到 Big5 或有 BOM 的檔案會讓書籤跑掉。編輯器端請用 src/util/fileText.ts，命令列端用 src/core/encoding.ts。讀的是自己的設定檔時，',
      'MAY_DECODE_TEXT',
    );
  });

  it('沒有內容相同的工具函式', () => {
    const seen = new Map<string, string[]>();
    for (const { key, at } of sources().flatMap(helperFunctionsIn)) {
      seen.set(key, [...(seen.get(key) ?? []), at]);
    }
    report(
      [...seen.values()].filter((v) => v.length > 1).map((v) => v.join(' ＝ ')),
      '請留一份並匯出，其他檔案改成引用它。分開放的副本很快就會只改到其中一份。',
    );
  });

  it(`函式不超過 ${MAX_FUNCTION_LINES} 行，已經超過的只能變短`, () => {
    const actual = new Map<string, number>();
    for (const f of sources()) {
      for (const { name, node } of functionsOf(f)) {
        const lines = f.ast.getLineAndCharacterOfPosition(node.end).line - f.ast.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        const key = `${f.rel}#${name}`;
        actual.set(key, Math.max(actual.get(key) ?? 0, lines));
      }
    }
    report(
      [...actual].filter(([key, lines]) => lines > (LONG_FUNCTIONS[key] ?? MAX_FUNCTION_LINES)).map(([key, lines]) => `${key} 有 ${lines} 行`),
      '請把其中一段抽成有名字的函式。',
    );
    report(
      Object.entries(LONG_FUNCTIONS)
        .filter(([key]) => (actual.get(key) ?? 0) <= MAX_FUNCTION_LINES)
        .map(([key]) => key),
      `這些函式已經在 ${MAX_FUNCTION_LINES} 行以內，請從 LONG_FUNCTIONS 移除。`,
    );
  });

  it('默默吞掉錯誤的寫法只能減少', () => {
    const swallowed = sources().flatMap(swallowedErrorsIn);
    assert.strictEqual(
      swallowed.length,
      MAX_SWALLOWED_ERRORS,
      swallowed.length > MAX_SWALLOWED_ERRORS
        ? `新增了吞掉錯誤的寫法。請處理失敗的情況（重試、保留原狀或告訴使用者）。\n${swallowed.map((s) => `  ${s}`).join('\n')}`
        : `減少了，請把 MAX_SWALLOWED_ERRORS 改成 ${swallowed.length}。`,
    );
  });

  it('指令收到的參數先當成未知資料，不直接宣告成文字、數字或布林值', () => {
    report(
      sources().flatMap(plainCommandArgsIn),
      '從選單或行號區觸發時，編輯器會多傳樹節點之類的參數。請宣告成 unknown，再用 src/util/commandArgs.ts 或 editorArgs.ts 取值。',
    );
  });

  it('選單條件不使用 Cursor 與舊版 VS Code 不支援的 !~', () => {
    const manifest = readText('package.json');
    report([...manifest.matchAll(/"(?:when|enablement)":\s*"[^"]*!~[^"]*"/g)].map((m) => m[0]), '請改用負向先行斷言，例如 =~ /^(?!foo)/。');
  });

  it('README 裡專案內的圖片用相對路徑，而且檔案存在', () => {
    const images = files(/^images\//);
    const problems = files(/^README.*\.md$/).flatMap((f) =>
      [...readText(f).matchAll(/!\[[^\]]*\]\(([^)\s]+)|\bsrc="([^"]+)"/g)]
        .map((m) => m[1] ?? m[2])
        .filter((image) => (/^https?:/.test(image) ? /github(?:usercontent)?\.com\/.*function-bookmarks\/.*\/images\//.test(image) : !images.includes(image)))
        .map((image) => `${f} ${image}`),
    );
    report(problems, '打包時會自動把相對路徑換成 GitHub 的網址，請寫成 images/ 開頭的相對路徑，並確認檔案存在。');
  });

  it('說明文件不提 Django', () => {
    report(files(/^README.*\.md$/).filter((f) => /django/i.test(readText(f))), '套件定位是通用工具，請改寫成不限框架的說法。');
  });
});
