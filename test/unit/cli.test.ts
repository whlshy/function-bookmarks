import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CliError, readText, rootFromScriptPath } from '../../src/cli/project';
import { run } from '../../src/cli/run';
import { parseStore, StoreData } from '../../src/storage/marks';

const PY = [
  'import os',
  '',
  '',
  'class ArticleView:',
  '    def get(self, request):',
  '        article = load(request)',
  '        return render(article)',
  '',
  '    def post(self, request):',
  '        save(request)',
  '',
  '',
  'def helper(payload):',
  '    data = parse(payload)',
  '    return data',
];

describe('CLI（給 AI Agent 用）', () => {
  let root: string;
  let sub: string;

  const write = (rel: string, text: string) => {
    const p = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  };
  const read = (rel: string) => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');
  const store = (): StoreData => parseStore(read('.vscode/function-bookmarks.json'))!;

  /** 執行一個指令，回傳結束碼與輸出。預設在子資料夾執行（確認會往上找專案根目錄）。 */
  async function fb(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
    let out = '';
    let err = '';
    const code = await run(argv, { cwd: sub, out: (t) => (out += `${t}\n`), err: (t) => (err += `${t}\n`) });
    return { code, out, err };
  }
  async function ok(...argv: string[]): Promise<string> {
    const r = await fb(...argv);
    assert.strictEqual(r.code, 0, `${argv.join(' ')}\n${r.err}`);
    return r.out;
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-cli-'));
    write('.git/HEAD', 'ref: refs/heads/main\n');
    write('app/views.py', PY.join('\n') + '\n');
    write('app/notes.unknownext', 'hello\n');
    sub = path.join(root, 'app');
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('複製到專案 skills 資料夾的 CLI 由自己的位置得知專案根目錄；其他位置不猜', () => {
    for (const agent of ['.cursor', '.claude', '.agents']) {
      assert.strictEqual(rootFromScriptPath(path.join(root, agent, 'skills', 'function-bookmarks', 'scripts', 'fb.js')), root, agent);
    }
    assert.strictEqual(rootFromScriptPath(path.join(root, 'dist', 'cli.js')), undefined);
    assert.strictEqual(rootFromScriptPath(path.join(root, '.other', 'skills', 'function-bookmarks', 'scripts', 'fb.js')), undefined);
    assert.strictEqual(rootFromScriptPath(undefined), undefined);
  });

  it('往上找專案根目錄時停在最近一個有 .vscode 的資料夾，不會跑去改上層專案的書籤', async () => {
    write('.vscode/function-bookmarks.json', '{"version":1,"symbols":[]}');
    write('nested/.vscode/settings.json', '{}');
    write('nested/a.py', 'def f():\n    pass\n');
    let err = '';
    const code = await run(['add', 'a.py#f'], { cwd: path.join(root, 'nested'), out: () => undefined, err: (t) => (err += t) });
    assert.strictEqual(code, 0, err);
    assert.ok(fs.existsSync(path.join(root, 'nested', '.vscode', 'function-bookmarks.json')));
    assert.strictEqual(read('.vscode/function-bookmarks.json'), '{"version":1,"symbols":[]}', '上層的書籤檔不動');
  });

  it('沒有書籤時；說明；不認得的指令', async () => {
    assert.ok((await ok('list')).includes('No bookmarks.'));
    const info = JSON.parse(await ok('info', '--json'));
    assert.deepStrictEqual([info.root, info.bookmarksFileExists, info.branch], [root, false, 'main']);
    assert.ok((await ok('help')).includes('fb add'));
    const bad = await fb('nope');
    assert.strictEqual(bad.code, 1);
    assert.ok(bad.err.includes('Unknown command'));
  });

  it('依名稱加函式書籤：建立書籤檔、加進 .git/info/exclude；名稱打錯時提示用 functions 查', async () => {
    const out = await ok('add', 'views.py#ArticleView.get', '--label', '文章頁', '--note', '要檢查權限', '--tags', 'auth,core', '--number', '1');
    assert.ok(out.startsWith('Added: app/views.py:5  method  ArticleView.get "文章頁"  [1]  #auth  #core  (note)'), out);
    const m = store().symbols[0];
    assert.deepStrictEqual(
      [m.file, m.path, m.kind, m.favorite, m.alias, m.note, m.tags, m.number, m.line],
      ['app/views.py', 'ArticleView.get', 'method', true, '文章頁', '要檢查權限', ['auth', 'core'], 1, 4],
    );
    assert.ok(read('.git/info/exclude').includes('.vscode/function-bookmarks.json'));

    const miss = await fb('add', 'views.py#ArticleView.put');
    assert.strictEqual(miss.code, 1);
    assert.ok(miss.err.includes('fb functions app/views.py'), miss.err);
  });

  it('依行號加書籤：函式名稱那一行加成函式書籤（同編輯器），--line 強制行號書籤；同一行不重複；號碼不能重複', async () => {
    await ok('add', 'views.py:13');
    assert.strictEqual(store().symbols[0].path, 'helper');
    await ok('add', 'views.py:6', '--label', '讀文章', '--number', '2');
    await ok('add', 'views.py:13', '--line');
    const bms = store().bookmarks;
    assert.deepStrictEqual(
      bms.map((b) => [b.line, b.label, b.number, b.anchor?.text, b.anchor?.symbolPath]),
      [
        [5, '讀文章', 2, 'article = load(request)', 'ArticleView.get'],
        [12, undefined, undefined, 'def helper(payload):', 'helper'],
      ],
    );
    const dup = await fb('add', 'views.py:6');
    assert.ok(dup.code !== 0 && dup.err.includes('already has a bookmark'));
    const taken = await fb('add', 'views.py:14', '--number', '2');
    assert.ok(taken.code !== 0 && taken.err.includes('Number 2 is already used by'), taken.err);
    const outOfRange = await fb('add', 'views.py:99');
    assert.ok(outOfRange.code !== 0 && outOfRange.err.includes('line 99 does not exist'));
  });

  it('list、show：目前位置、號碼、標籤、備註與程式碼；依號碼、id、檔案#函式、檔案:行號都找得到', async () => {
    await ok('add', 'views.py#helper', '--number', '1', '--note', '- 解析\n- 回傳');
    await ok('add', 'views.py:6', '--label', '讀文章', '--tags', 'core');
    const list = await ok('list');
    assert.deepStrictEqual(
      list.trim().split('\n').map((l) => l.split('  ').slice(0, 3).join(' | ')),
      ['app/views.py:6 | line | "讀文章"', 'app/views.py:13 | function | helper'],
    );
    assert.ok((await ok('list', '--tag', 'core')).includes('讀文章'));
    assert.ok(!(await ok('list', '--tag', 'core')).includes('helper'));
    assert.ok((await ok('list', '--query', '解析')).includes('helper'), '搜尋也比對備註');

    const shown = await ok('show', '1');
    assert.ok(shown.includes('Note:\n- 解析\n- 回傳'));
    assert.ok(shown.includes('Code (from line 13):\ndef helper(payload):\n    data = parse(payload)\n    return data'), shown);
    const id = store().bookmarks[0].id;
    for (const ref of [id, 'views.py:6', 'app/views.py:6']) {
      assert.ok((await ok('show', ref)).includes('讀文章'), ref);
    }
    assert.ok((await ok('show', 'app/views.py#helper')).includes('helper'));
    const json = JSON.parse(await ok('show', 'views.py:6', '--json'));
    assert.deepStrictEqual([json.kind, json.line, json.name, json.codeStartLine], ['line', 6, '讀文章', 3]);
  });

  it('程式碼改過（編輯器沒開）：函式依名稱、行號書籤依記得的內容找到新位置；內容不見了標需確認', async () => {
    await ok('add', 'views.py#ArticleView.post');
    await ok('add', 'views.py:6', '--label', '讀文章');
    await ok('add', 'views.py:14', '--label', '解析');
    write('app/views.py', ['# header', '# more', ...PY.slice(0, 13), '    return payload'].join('\n') + '\n');
    const rows = JSON.parse(await ok('list', '--json')) as { name?: string; function?: string; line: number; status?: string }[];
    assert.deepStrictEqual(
      rows.map((r) => [r.name ?? r.function, r.line, r.status]),
      [
        ['讀文章', 8, undefined],
        ['ArticleView.post', 11, undefined],
        ['解析', 14, 'needs checking'],
      ],
    );
    fs.rmSync(path.join(root, 'app', 'views.py'));
    const gone = JSON.parse(await ok('list', '--json')) as { status?: string }[];
    assert.deepStrictEqual(gone.map((r) => r.status), ['needs checking', 'file not found', 'needs checking']);
  });

  it('set：名稱、備註（取代與附加）、標籤增減、號碼（0 移除）；remove', async () => {
    await ok('add', 'views.py#helper', '--label', 'A');
    await ok('add', 'views.py:6');
    await ok('set', 'views.py#helper', '--label', 'B', '--note', '第一段', '--number', '3', '--tags', 'x,y');
    await ok('set', 'views.py#helper', '--append-note', '第二段', '--add-tag', 'z', '--remove-tag', 'x');
    let m = store().symbols[0];
    assert.deepStrictEqual([m.alias, m.note, m.tags, m.number], ['B', '第一段\n\n第二段', ['y', 'z'], 3]);
    await ok('set', '3', '--label', '', '--number', '0');
    m = store().symbols[0];
    assert.deepStrictEqual([m.alias, m.number], [undefined, undefined]);

    await ok('set', 'views.py:6', '--label', '讀文章', '--note', 'n', '--number', '3');
    assert.deepStrictEqual([store().bookmarks[0].label, store().bookmarks[0].note, store().bookmarks[0].number], ['讀文章', 'n', 3]);
    await ok('set', 'views.py:6', '--note', '');
    assert.strictEqual(store().bookmarks[0].note, undefined);

    await ok('remove', 'views.py:6');
    assert.strictEqual(store().bookmarks.length, 0);
    await ok('remove', 'views.py#helper');
    assert.ok(!store().symbols.some((s) => s.favorite), '函式書籤取消收藏（與編輯器相同）');
    const missing = await fb('remove', 'views.py:6');
    assert.ok(missing.code !== 0 && missing.err.includes('No bookmark matches'));
  });

  it('set --line：移動行號書籤並保留其他欄位、重算 anchor、支援併用其他參數與 --json', async () => {
    await ok('add', 'views.py:6', '--label', '讀文章', '--note', '原本備註', '--tags', 'auth,core', '--number', '2');
    // 手動補上顏色與來源欄位，確認移動時一併保留
    const orig = store();
    orig.bookmarks[0].color = 'blue';
    orig.bookmarks[0].source = { author: 'alex', importId: 'imp1', originalId: 'orig1', importedAt: '2026-01-01T00:00:00.000Z' };
    write('.vscode/function-bookmarks.json', JSON.stringify(orig, null, 2));
    const id = orig.bookmarks[0].id;

    // 移到 helper 內的第 14 行，同時附加備註
    const movedJson = JSON.parse(await ok('set', id, '--line', '14', '--append-note', '補充說明', '--json'));
    assert.deepStrictEqual([movedJson.ref, movedJson.line, movedJson.name, movedJson.number, movedJson.status], [id, 14, '讀文章', 2, undefined]);

    const bm = store().bookmarks[0];
    assert.strictEqual(bm.line, 13);
    assert.deepStrictEqual(
      [bm.label, bm.note, bm.tags, bm.number, bm.color, bm.source?.author, bm.status],
      ['讀文章', '原本備註\n\n補充說明', ['auth', 'core'], 2, 'blue', 'alex', undefined],
    );
    assert.deepStrictEqual(
      [bm.anchor?.text, bm.anchor?.symbolPath, bm.anchor?.symbolOffset],
      ['data = parse(payload)', 'helper', 1],
    );

    // 移到自己目前正常所在的行：不報錯、不改位置，同時可修改其他欄位
    const anchorBefore = bm.anchor;
    await ok('set', id, '--line', '14', '--label', '解析資料');
    assert.strictEqual(store().bookmarks[0].line, 13);
    assert.deepStrictEqual(store().bookmarks[0].anchor, anchorBefore);
    assert.strictEqual(store().bookmarks[0].label, '解析資料');
  });

  it('set --line：檔案在編輯器外改過時，以目前換算出的位置判斷，移到存檔裡的舊行號也會真的移過去', async () => {
    await ok('add', 'views.py:6', '--label', '讀文章');
    const id = store().bookmarks[0].id;
    // 前面插入兩行：書籤依內容換算到第 8 行，但存檔裡的行號仍是舊的第 6 行
    const lines = ['# header', '# more', ...PY];
    write('app/views.py', lines.join('\n') + '\n');
    assert.strictEqual(JSON.parse(await ok('show', id, '--json')).line, 8);
    assert.strictEqual(store().bookmarks[0].line, 5);
    // 指定移到第 6 行（剛好等於存檔裡的舊行號）：要移到新內容的第 6 行，不能當成「已經在這一行」而略過
    const moved = JSON.parse(await ok('set', id, '--line', '6', '--json'));
    assert.strictEqual(moved.line, 6);
    assert.strictEqual(store().bookmarks[0].anchor?.text, lines[5].trim());
  });

  it('set --line：需確認的書籤（存檔標 lost 或檔案改動導致）移到正確行或就地恢復後狀態正常', async () => {
    await ok('add', 'views.py:14', '--label', '解析');
    const id = store().bookmarks[0].id;

    // 1. 檔案改動使原本內容不見（resolveAll 判成 needs checking），就地移回第 14 行恢復正常
    write('app/views.py', [...PY.slice(0, 13), '    parsed = decode(payload)', '    return parsed'].join('\n') + '\n');
    const before = JSON.parse(await ok('list', '--json')) as { line: number; status?: string }[];
    assert.deepStrictEqual([before[0].line, before[0].status], [14, 'needs checking']);

    const fixed = JSON.parse(await ok('set', id, '--line', '14', '--json'));
    assert.deepStrictEqual([fixed.line, fixed.status], [14, undefined]);
    assert.strictEqual(store().bookmarks[0].anchor?.text, 'parsed = decode(payload)');
    assert.strictEqual(store().bookmarks[0].status, undefined);

    // 2. 存檔本身標記 status: 'lost' 的書籤，移回它自己目前所在的行也會重新記住內容並清掉 status
    const data = store();
    data.bookmarks[0].status = 'lost';
    data.bookmarks[0].anchor = { text: 'old deleted line', before: [], after: [] };
    write('.vscode/function-bookmarks.json', JSON.stringify(data, null, 2));

    const fixedStored = JSON.parse(await ok('set', id, '--line', '14', '--json'));
    assert.deepStrictEqual([fixedStored.line, fixedStored.status], [14, undefined]);
    assert.strictEqual(store().bookmarks[0].status, undefined);
    assert.strictEqual(store().bookmarks[0].anchor?.text, 'parsed = decode(payload)');
  });

  it('set --line 錯誤處理：函式書籤、非整數、超出範圍、讀不到檔案、目標行已有書籤', async () => {
    await ok('add', 'views.py#helper');
    await ok('add', 'views.py:6', '--label', 'A');
    await ok('add', 'views.py:10', '--label', 'B');
    const idA = store().bookmarks.find((b) => b.label === 'A')!.id;

    // 函式書籤不可用 --line
    const onFn = await fb('set', 'views.py#helper', '--line', '14');
    assert.ok(onFn.code !== 0 && onFn.err.includes('--line'), onFn.err);

    // 非整數
    for (const bad of ['1.5', 'abc', '']) {
      const r = await fb('set', idA, '--line', bad);
      assert.ok(r.code !== 0 && r.err.includes('integer'), `${bad}: ${r.err}`);
    }

    // 超出範圍（含 0、負數、大於行數）
    for (const bad of ['0', '-2', '99']) {
      const r = await fb('set', idA, '--line', bad);
      assert.ok(r.code !== 0 && r.err.includes(`line ${bad} does not exist`), `${bad}: ${r.err}`);
    }

    // 目標行已有另一個存在的行號書籤
    const conflict = await fb('set', idA, '--line', '10');
    assert.ok(conflict.code !== 0 && conflict.err.includes('Line 10 already has a bookmark.'), conflict.err);

    // 若目標行的另一個書籤屬於別的分支或標記為 notOnBranch，不阻擋移動
    const data = store();
    const bmB = data.bookmarks.find((b) => b.label === 'B')!;
    bmB.status = 'notOnBranch';
    write('.vscode/function-bookmarks.json', JSON.stringify(data, null, 2));
    await ok('set', idA, '--line', '10');
    assert.strictEqual(store().bookmarks.find((b) => b.id === idA)!.line, 9);

    // 檔案讀不到時回錯誤
    fs.rmSync(path.join(root, 'app', 'views.py'));
    const noFile = await fb('set', idA, '--line', '5');
    assert.ok(noFile.code !== 0 && noFile.err.includes('Cannot read app/views.py'), noFile.err);
  });

  it('guide：有編號的在前、附備註與程式碼；--no-code 不含程式碼', async () => {
    await ok('add', 'views.py#helper', '--number', '2', '--note', '最後解析');
    await ok('add', 'views.py#ArticleView.get', '--number', '1', '--label', '入口');
    await ok('add', 'views.py:10', '--label', '存檔');
    const md = await ok('guide');
    assert.ok(md.indexOf('## 1. 入口') < md.indexOf('## 2. helper'));
    assert.ok(md.indexOf('## 2. helper') < md.indexOf('## 存檔'));
    assert.ok(md.includes('```python\ndef helper(payload):'));
    assert.ok(md.includes('最後解析'));
    assert.ok(!(await ok('guide', '--no-code')).includes('```'));
  });

  it('functions：列出偵測到的函式與是否已加書籤；沒有內建規則的檔案說明改用行號書籤', async () => {
    await ok('add', 'views.py#helper');
    const out = await ok('functions', 'views.py');
    assert.ok(out.includes('class ArticleView  lines 4-10'), out);
    assert.ok(out.includes('  method ArticleView.get  lines 5-7'));
    assert.ok(out.includes('function helper  lines 13-15  [bookmarked]'));
    const unknown = await fb('functions', 'notes.unknownext');
    assert.ok(unknown.code !== 0 && unknown.err.includes('--line'), unknown.err);
  });

  it('settings.json（含註解）的自訂規則與停用規則也會套用', async () => {
    write(
      '.vscode/settings.json',
      [
        '{',
        '  // 自訂：全大寫的常數列成 block',
        '  "functionBookmarks.detection.rules": [',
        '    { "id": "const", "languages": ["python"], "pattern": "^(?<name>[A-Z_]{3,})\\\\s*=", "kind": "block", "body": "statement" },',
        '  ],',
        '  "functionBookmarks.detection.disabledRules": ["py-class", "py-method"],',
        '}',
      ].join('\n'),
    );
    write('app/views.py', ['ROUTES = []', ...PY].join('\n'));
    const out = await ok('functions', 'views.py');
    assert.ok(out.includes('block ROUTES'), out);
    assert.ok(!out.includes('ArticleView'), '停用的規則不套用');
  });

  it('保護：書籤檔壞掉時不寫入；書籤存在編輯器內部時拒絕修改；專案外的路徑', async () => {
    write('.vscode/function-bookmarks.json', '{ oops');
    const broken = await fb('add', 'views.py#helper');
    assert.strictEqual(broken.code, 2);
    assert.strictEqual(read('.vscode/function-bookmarks.json'), '{ oops', '壞掉的檔案保持原樣');

    write('.vscode/function-bookmarks.json', '{"version":1,"symbols":[]}');
    write('.vscode/settings.json', '{ "functionBookmarks.storage": "workspaceState" }');
    const inEditor = await fb('add', 'views.py#helper');
    assert.strictEqual(inEditor.code, 3);
    assert.ok((await ok('info')).includes('stores bookmarks inside the editor'));

    fs.rmSync(path.join(root, '.vscode', 'settings.json'));
    const outside = await fb('add', path.join(os.tmpdir(), 'x.py:1'));
    assert.ok(outside.code !== 0 && outside.err.includes('outside the project'), outside.err);
  });

  it('readText 錯誤分類：找不到回傳 undefined；暫時性錯誤重試後成功或丟 CliError；非 ENOENT（如目標為資料夾）不當空檔繼續寫', async () => {
    // 1. 找不到檔案（ENOENT）→ undefined
    assert.strictEqual(await readText(path.join(root, '.vscode', 'does-not-exist.json')), undefined);

    // 2. 暫時性錯誤（EBUSY）在重試次數內恢復 → 成功回傳內容
    let attempts = 0;
    const recovered = await readText('fake.json', {
      retries: 3,
      retryDelayMs: 5,
      readFile: async () => {
        attempts++;
        if (attempts < 3) {
          throw Object.assign(new Error('busy'), { code: 'EBUSY' });
        }
        return '{"version":1,"symbols":[]}';
      },
    });
    assert.strictEqual(attempts, 3);
    assert.strictEqual(recovered, '{"version":1,"symbols":[]}');

    // 3. 暫時性錯誤（EACCES）持續超過重試次數 → 丟出 CliError
    let failedAttempts = 0;
    await assert.rejects(
      () =>
        readText('fake.json', {
          label: 'bookmarks file (.vscode/function-bookmarks.json)',
          retries: 2,
          retryDelayMs: 5,
          readFile: async () => {
            failedAttempts++;
            throw Object.assign(new Error('locked'), { code: 'EACCES' });
          },
        }),
      (err: unknown) => err instanceof CliError && err.message.includes('Could not read bookmarks file') && err.message.includes('EACCES'),
    );
    assert.strictEqual(failedAttempts, 3, '初始 1 次＋重試 2 次 = 共嘗試 3 次');

    // 4. 把書籤檔路徑設成資料夾（穩定製造非 ENOENT 錯誤）→ readText 丟 CliError，且 fb add 拒絕覆寫
    const dirAsStore = path.join(root, '.vscode', 'function-bookmarks.json');
    fs.mkdirSync(dirAsStore, { recursive: true });
    await assert.rejects(
      () => readText(dirAsStore, { retries: 1, retryDelayMs: 5 }),
      (err: unknown) => err instanceof CliError && err.message.includes('Could not read'),
    );
    const addRes = await fb('add', 'views.py#helper');
    assert.notStrictEqual(addRes.code, 0, '無法讀取書籤檔時不可當成空檔繼續寫入');
    assert.ok(addRes.err.includes('Could not read bookmarks file'), addRes.err);
    assert.ok(fs.statSync(dirAsStore).isDirectory(), '原本的目標路徑不應被覆寫');
  });

  it('書籤以外的檔案讀不到（程式檔、settings.json 是資料夾）時照舊略過，不讓整個指令失敗', async () => {
    write(
      '.vscode/function-bookmarks.json',
      JSON.stringify({ version: 1, symbols: [], bookmarks: [{ id: 'dir-bm', file: 'app/folder.py', line: 0, label: '指到資料夾' }] }),
    );
    fs.mkdirSync(path.join(root, 'app', 'folder.py'), { recursive: true });
    fs.mkdirSync(path.join(root, '.vscode', 'settings.json'), { recursive: true });
    const out = await ok('list');
    assert.ok(out.includes('指到資料夾'), out);
  });

  it('readStore 遇到短暫空檔會重讀保留原有書籤；一直讀到空檔仍照舊當空檔', async () => {
    // 1. 先寫入原有書籤，模擬前兩次讀到空字串、第三次讀到完整內容時 fb add 不可覆蓋原有書籤
    await ok('add', 'views.py#ArticleView.get', '--label', '原有函式');
    await ok('add', 'views.py:6', '--label', '原有行號');

    let reads = 0;
    let out = '';
    let err = '';
    const code = await run(['add', 'views.py#helper', '--label', '新函式'], {
      cwd: sub,
      out: (t) => (out += `${t}\n`),
      err: (t) => (err += `${t}\n`),
      readStoreFile: async (filePath) => {
        reads++;
        if (reads <= 2) {
          return '';
        }
        return fs.promises.readFile(filePath, 'utf8');
      },
    });
    assert.strictEqual(code, 0, err);
    assert.ok(reads >= 3, `應至少重讀至第 3 次（實際：${reads}）`);
    assert.deepStrictEqual(
      store().symbols.map((s) => s.path).sort(),
      ['ArticleView.get', 'helper'],
      '原有函式書籤應完整保留',
    );
    assert.deepStrictEqual(
      store().bookmarks.map((b) => b.label),
      ['原有行號'],
      '原有行號書籤應完整保留',
    );

    // 2. 書籤檔一直讀到空字串時，重讀後照舊當成空檔處理
    write('.vscode/function-bookmarks.json', '');
    let emptyReads = 0;
    let listOut = '';
    let listErr = '';
    const listCode = await run(['list'], {
      cwd: sub,
      out: (t) => (listOut += `${t}\n`),
      err: (t) => (listErr += `${t}\n`),
      readStoreFile: async () => {
        emptyReads++;
        return '';
      },
    });
    assert.strictEqual(listCode, 0, listErr);
    assert.strictEqual(emptyReads, 6, '初始 1 次＋重讀 5 次 = 共讀 6 次');
    assert.ok(listOut.includes('No bookmarks.'), listOut);

    await ok('add', 'views.py#helper');
    assert.deepStrictEqual(store().symbols.map((s) => s.path), ['helper']);
  });

  it('.git/info/exclude 無法讀取（是資料夾）時，fb add 仍成功且不覆寫它', async () => {
    const excludeDir = path.join(root, '.git', 'info', 'exclude');
    fs.mkdirSync(excludeDir, { recursive: true });
    const marker = path.join(excludeDir, 'keep.txt');
    fs.writeFileSync(marker, 'do not overwrite', 'utf8');

    await ok('add', 'views.py#helper');
    assert.deepStrictEqual(store().symbols.map((s) => s.path), ['helper']);
    assert.ok(fs.statSync(excludeDir).isDirectory(), 'info/exclude 應維持資料夾不被覆寫');
    assert.strictEqual(fs.readFileSync(marker, 'utf8'), 'do not overwrite');
  });
});
