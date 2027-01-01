import * as assert from 'assert';
import * as cp from 'child_process';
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
    const orig = store();
    orig.bookmarks[0].color = 'blue';
    orig.bookmarks[0].source = { author: 'alex', importId: 'imp1', originalId: 'orig1', importedAt: '2026-01-01T00:00:00.000Z' };
    write('.vscode/function-bookmarks.json', JSON.stringify(orig, null, 2));
    const id = orig.bookmarks[0].id;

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

    const anchorBefore = bm.anchor;
    await ok('set', id, '--line', '14', '--label', '解析資料');
    assert.strictEqual(store().bookmarks[0].line, 13);
    assert.deepStrictEqual(store().bookmarks[0].anchor, anchorBefore);
    assert.strictEqual(store().bookmarks[0].label, '解析資料');
  });

  it('set --line：檔案在編輯器外改過時，以目前換算出的位置判斷，移到存檔裡的舊行號也會真的移過去', async () => {
    await ok('add', 'views.py:6', '--label', '讀文章');
    const id = store().bookmarks[0].id;
    const lines = ['# header', '# more', ...PY];
    write('app/views.py', lines.join('\n') + '\n');
    assert.strictEqual(JSON.parse(await ok('show', id, '--json')).line, 8);
    assert.strictEqual(store().bookmarks[0].line, 5);
    const moved = JSON.parse(await ok('set', id, '--line', '6', '--json'));
    assert.strictEqual(moved.line, 6);
    assert.strictEqual(store().bookmarks[0].anchor?.text, lines[5].trim());
  });

  it('set --line：需確認的書籤（存檔標 lost 或檔案改動導致）移到正確行或就地恢復後狀態正常', async () => {
    await ok('add', 'views.py:14', '--label', '解析');
    const id = store().bookmarks[0].id;

    write('app/views.py', [...PY.slice(0, 13), '    parsed = decode(payload)', '    return parsed'].join('\n') + '\n');
    const before = JSON.parse(await ok('list', '--json')) as { line: number; status?: string }[];
    assert.deepStrictEqual([before[0].line, before[0].status], [14, 'needs checking']);

    const fixed = JSON.parse(await ok('set', id, '--line', '14', '--json'));
    assert.deepStrictEqual([fixed.line, fixed.status], [14, undefined]);
    assert.strictEqual(store().bookmarks[0].anchor?.text, 'parsed = decode(payload)');
    assert.strictEqual(store().bookmarks[0].status, undefined);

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

    const onFn = await fb('set', 'views.py#helper', '--line', '14');
    assert.ok(onFn.code !== 0 && onFn.err.includes('--line'), onFn.err);

    for (const bad of ['1.5', 'abc', '']) {
      const r = await fb('set', idA, '--line', bad);
      assert.ok(r.code !== 0 && r.err.includes('integer'), `${bad}: ${r.err}`);
    }

    for (const bad of ['0', '-2', '99']) {
      const r = await fb('set', idA, '--line', bad);
      assert.ok(r.code !== 0 && r.err.includes(`line ${bad} does not exist`), `${bad}: ${r.err}`);
    }

    const conflict = await fb('set', idA, '--line', '10');
    assert.ok(conflict.code !== 0 && conflict.err.includes('Line 10 already has a bookmark.'), conflict.err);

    const data = store();
    const bmB = data.bookmarks.find((b) => b.label === 'B')!;
    bmB.status = 'notOnBranch';
    write('.vscode/function-bookmarks.json', JSON.stringify(data, null, 2));
    await ok('set', idA, '--line', '10');
    assert.strictEqual(store().bookmarks.find((b) => b.id === idA)!.line, 9);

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

  it('專案資料夾連不上時不當成沒有書籤檔；連線閃斷時重讀一次', async () => {
    const notFound = () => Object.assign(new Error('no such file'), { code: 'ENOENT' });
    const missing = async (): Promise<string> => {
      throw notFound();
    };
    await assert.rejects(() => readText('a.json', { folder: path.join(root, 'gone'), readFile: missing }), /Could not read a\.json \(.*gone is unavailable\)/);
    assert.strictEqual(await readText('a.json', { folder: root, readFile: missing }), undefined);
    let reads = 0;
    const flaky = async () => {
      if (++reads === 1) {
        throw notFound();
      }
      return '{}';
    };
    assert.strictEqual(await readText('a.json', { folder: root, readFile: flaky }), '{}');
  });

  it('readText 錯誤分類：找不到回傳 undefined；暫時性錯誤重試後成功或丟 CliError；非 ENOENT（如目標為資料夾）不當空檔繼續寫', async () => {
    assert.strictEqual(await readText(path.join(root, '.vscode', 'does-not-exist.json')), undefined);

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

  it('同時啟動 20 個 CLI 子程序新增書籤，全部成功且全部保留在書籤檔中', async function () {
    this.timeout(30000);
    const lines = Array.from({ length: 30 }, (_, i) => `val_${i} = ${i}`);
    write('app/concurrent.py', lines.join('\n') + '\n');
    const cliEntry = path.resolve(__dirname, '../../../out/src/cli/main.js');
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        new Promise<{ i: number; code: number | null; err: string }>((resolve) => {
          cp.execFile(
            process.execPath,
            [cliEntry, 'add', `app/concurrent.py:${i + 1}`, '--line', '--label', `bm-${i + 1}`],
            { cwd: root },
            (error, _stdout, stderr) => {
              const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
              resolve({ i: i + 1, code, err: stderr.trim() });
            },
          );
        }),
      ),
    );
    const failed = results.filter((r) => r.code !== 0);
    assert.deepStrictEqual(failed, [], `部分子程序失敗：${JSON.stringify(failed)}`);
    const saved = store().bookmarks.filter((b) => b.file === 'app/concurrent.py');
    assert.strictEqual(saved.length, 20, `預期留下 20 筆書籤，實際只有 ${saved.length} 筆`);
    assert.deepStrictEqual(
      saved.map((b) => b.label).sort(),
      Array.from({ length: 20 }, (_, i) => `bm-${i + 1}`).sort(),
    );
    const vscodeFiles = fs.readdirSync(path.join(root, '.vscode'));
    assert.deepStrictEqual(vscodeFiles, ['function-bookmarks.json'], '專案 .vscode 內不可殘留鎖檔或暫存檔');
  });

  it('不認得的旗標回報錯誤並列出該指令可用旗標，全域旗標 json、root、help 皆可使用', async () => {
    const badAddTag = await fb('add', 'views.py:6', '--tag', 'core');
    assert.notStrictEqual(badAddTag.code, 0);
    assert.ok(badAddTag.err.includes('--tag'), badAddTag.err);
    assert.ok(badAddTag.err.includes('--tags'), badAddTag.err);

    const typoNumber = await fb('add', 'views.py:6', '--nmber', '1');
    assert.notStrictEqual(typoNumber.code, 0);
    assert.ok(typoNumber.err.includes('--nmber'), typoNumber.err);
    assert.ok(typoNumber.err.includes('--number'), typoNumber.err);

    const trailingTypo = await fb('list', '--bogus');
    assert.notStrictEqual(trailingTypo.code, 0);
    assert.ok(trailingTypo.err.includes('--bogus'), trailingTypo.err);
    assert.ok(trailingTypo.err.includes('--query'), trailingTypo.err);

    const badInfoFlag = await fb('info', '--file', 'views.py');
    assert.notStrictEqual(badInfoFlag.code, 0);
    assert.ok(badInfoFlag.err.includes('--file'), badInfoFlag.err);
    assert.ok(badInfoFlag.err.includes('--json'), badInfoFlag.err);

    assert.ok((await ok('info', '--root', root, '--json')).includes('"root"'));
    assert.ok((await ok('add', '--help')).includes('fb add'));
    assert.ok((await ok('guide', '--json')).includes('Walkthrough'));
  });

  it('單一減號的旗標、多出來的參數會說明錯在哪裡，不會默默忽略', async () => {
    for (const flag of ['-l', '-n', '-t']) {
      const r = await fb('add', 'views.py:3', flag, 'x');
      assert.strictEqual(r.code, 1);
      assert.ok(r.err.includes(`Unknown option "${flag}"`), r.err);
    }
    const extra = await fb('add', 'views.py:6', 'views.py:7');
    assert.strictEqual(extra.code, 1);
    assert.ok(extra.err.includes('Unexpected argument "views.py:7"'), extra.err);
    assert.strictEqual((await fb('list', 'views.py')).code, 1);
    assert.strictEqual(fs.existsSync(path.join(root, '.vscode', 'function-bookmarks.json')), false);
    await ok('add', 'views.py:6', '--note', '- 清單開頭的備註');
    assert.strictEqual(store().bookmarks![0].note, '- 清單開頭的備註');
    write('app/-dash.py', 'x = 1\n');
    await ok('add', '--line', '--', '-dash.py:1');
    assert.strictEqual(store().bookmarks!.length, 2);
  });

  it('開關型旗標可寫 =true、=false，其他值回報錯誤；--line 放在 add 前面也可以', async () => {
    const text = await ok('list', '--json=false');
    assert.strictEqual(text.trim(), 'No bookmarks.');
    assert.deepStrictEqual(JSON.parse(await ok('list', '--json=true')), []);
    const wrong = await fb('list', '--json=yes');
    assert.strictEqual(wrong.code, 1);
    assert.ok(wrong.err.includes('--json does not take a value'), wrong.err);

    await ok('add', 'views.py:5', '--line=false');
    assert.deepStrictEqual(store().symbols.map((m) => m.path), ['ArticleView.get']);
    await ok('--line', 'add', 'views.py:9');
    assert.deepStrictEqual(store().bookmarks!.map((b) => b.line), [8]);
    await ok('--line', '7', 'set', 'views.py:9');
    assert.deepStrictEqual(store().bookmarks!.map((b) => b.line), [6]);
  });

  it('目標少了檔名（:2）時說明正確的寫法', async () => {
    const r = await fb('add', ':2');
    assert.strictEqual(r.code, 1);
    assert.ok(r.err.includes('Give a function (<file>#<Function.path>) or a line (<file>:<line>)'), r.err);
  });

  it('檔案編碼和設定不同時：不把亂碼寫進書籤，原有書籤也不會誤標需確認', async () => {
    const bytes = Buffer.concat([Buffer.from('def f():\n    title = "'), Buffer.from([0xa4, 0xa4, 0xa4, 0xe5]), Buffer.from('"\n    return title\n')]);
    fs.writeFileSync(path.join(root, 'app', 'legacy.py'), bytes);
    write('.vscode/settings.json', '{ "files.encoding": "big5" }');
    await ok('add', 'legacy.py:2', '--label', '標題');
    assert.strictEqual(store().bookmarks![0].anchor?.text, 'title = "中文"');

    write('.vscode/settings.json', '{}');
    const refused = await fb('add', 'legacy.py:3');
    assert.strictEqual(refused.code, 1);
    assert.ok(refused.err.includes('files.encoding'), refused.err);
    assert.strictEqual((await fb('set', store().bookmarks![0].id, '--line', '3')).code, 1);
    const [item] = JSON.parse(await ok('list', '--json')) as { line: number; status?: string }[];
    assert.deepStrictEqual([item.line, item.status], [2, undefined]);
    assert.strictEqual(store().bookmarks!.length, 1);

    write('app/mark.py', 'mark = "\uFFFD"\n');
    await ok('add', 'mark.py:1');
  });

  it('函式名稱本身含 #（jQuery 事件）時，照 functions 列出的名稱就能新增', async () => {
    write('page.js', ["$('#save').on('click', function () {", '  go();', '});', ''].join('\n'));
    const listed = await fb('functions', 'page.js', '--json');
    const name = (JSON.parse(listed.out) as { function: string }[])[0].function;
    assert.ok(name.startsWith('#'), name);
    const added = await fb('add', `page.js#${name}`);
    assert.strictEqual(added.code, 0, added.err);
    assert.strictEqual((await fb('show', `page.js#${name}`)).code, 0);
    assert.strictEqual((await fb('remove', `page.js#${name}`)).code, 0);
  });

  it('路徑含 #（如 C#/b.js）時，add、show、set、remove 都能正確解析行號與函式書籤', async () => {
    write('C#/b.js', ['function foo() {', '  const x = 1;', '  return x;', '}', ''].join('\n'));
    const runAtRoot = async (...argv: string[]) => {
      let out = '';
      let err = '';
      const code = await run(argv, { cwd: root, out: (t) => (out += `${t}\n`), err: (t) => (err += `${t}\n`) });
      return { code, out, err };
    };

    const addLine = await runAtRoot('add', 'C#/b.js:3', '--label', '回傳值');
    assert.strictEqual(addLine.code, 0, addLine.err);
    assert.ok(addLine.out.includes('C#/b.js:3'), addLine.out);

    const addFn = await runAtRoot('add', 'C#/b.js#foo', '--label', '主函式');
    assert.strictEqual(addFn.code, 0, addFn.err);
    assert.ok(addFn.out.includes('C#/b.js:1'), addFn.out);

    const showLine = await runAtRoot('show', 'C#/b.js:3');
    assert.strictEqual(showLine.code, 0, showLine.err);
    assert.ok(showLine.out.includes('回傳值'), showLine.out);

    const showFn = await runAtRoot('show', 'C#/b.js#foo');
    assert.strictEqual(showFn.code, 0, showFn.err);
    assert.ok(showFn.out.includes('主函式'), showFn.out);

    const setLine = await runAtRoot('set', 'C#/b.js:3', '--label', '新回傳值');
    assert.strictEqual(setLine.code, 0, setLine.err);
    assert.ok(setLine.out.includes('新回傳值'), setLine.out);

    const setFn = await runAtRoot('set', 'C#/b.js#foo', '--label', '新主函式');
    assert.strictEqual(setFn.code, 0, setFn.err);
    assert.ok(setFn.out.includes('新主函式'), setFn.out);

    const absLine = await runAtRoot('show', `${path.join(root, 'C#', 'b.js')}:3`);
    assert.strictEqual(absLine.code, 0, absLine.err);
    assert.ok(absLine.out.includes('新回傳值'), absLine.out);

    const rmLine = await runAtRoot('remove', 'C#/b.js:3');
    assert.strictEqual(rmLine.code, 0, rmLine.err);

    const rmFn = await runAtRoot('remove', 'C#/b.js#foo');
    assert.strictEqual(rmFn.code, 0, rmFn.err);
  });

  it('支援 UTF-16 BOM 與 settings.json 的 files.encoding（如 Big5）解碼來源檔', async () => {
    const utf16Text = 'def hello():\n    msg = "你好"\n    return msg\n';
    const utf16Body = Buffer.from(utf16Text, 'utf16le');
    const utf16WithBom = Buffer.concat([Buffer.from([0xff, 0xfe]), utf16Body]);
    fs.writeFileSync(path.join(root, 'app', 'u16.py'), utf16WithBom);

    await ok('add', 'u16.py:2', '--line', '--label', 'UTF16書籤');
    const u16Show = JSON.parse(await ok('show', 'u16.py:2', '--json'));
    assert.ok(u16Show.code.includes('msg = "你好"'), u16Show.code);
    assert.strictEqual(store().bookmarks.find((b) => b.label === 'UTF16書籤')?.anchor?.text, 'msg = "你好"');
    assert.strictEqual(u16Show.status, undefined);

    write('.vscode/settings.json', JSON.stringify({ 'files.encoding': 'big5' }));
    const big5Bytes = Buffer.concat([
      Buffer.from('def greet():\n    x = "', 'ascii'),
      Buffer.from([0xa4, 0xa4, 0xa4, 0xe5]),
      Buffer.from('"\n    return x\n', 'ascii'),
    ]);
    fs.writeFileSync(path.join(root, 'app', 'big5.py'), big5Bytes);

    await ok('add', 'big5.py:2', '--line', '--label', 'Big5書籤');
    const big5Show = JSON.parse(await ok('show', 'big5.py:2', '--json'));
    assert.ok(big5Show.code.includes('x = "中文"'), big5Show.code);
    assert.strictEqual(store().bookmarks.find((b) => b.label === 'Big5書籤')?.anchor?.text, 'x = "中文"');
    assert.strictEqual(big5Show.status, undefined);
  });
});
