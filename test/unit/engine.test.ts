import * as assert from 'assert';
import { BUILTIN_RULES } from '../../src/detection/languages';
import { detectSymbols, findInnermost, mergeRules, renderNameTemplate } from '../../src/detection/engine';
import { DetectionRule } from '../../src/detection/types';
import { detect, lines, outline, ranges } from './helpers';

describe('detectSymbols 規則引擎', () => {
  it('brace：配對大括號，略過字串與註解裡的括號', () => {
    const r = detect(
      lines(
        'function a() {',
        '  const s = "}";',
        '  // }',
        '  if (x) { y(); }',
        '}',
        'function b() {}',
      ),
      'typescript',
    );
    assert.deepStrictEqual(outline(r.symbols), { 'function a@0-4': {}, 'function b@5-5': {} });
  });

  it('brace：參數跨多行、參數型別含大括號', () => {
    const r = detect(
      lines(
        'function a(',
        '  opts: { x: number },',
        '  b: string,',
        '): void {',
        '  return;',
        '}',
      ),
      'typescript',
    );
    assert.deepStrictEqual(outline(r.symbols), { 'function a@0-5': {} });
  });

  it('brace：箭頭函式只有運算式時，到該行結束', () => {
    const r = detect(lines('const f = (a) => a + 1', 'const g = (a) =>', '  a * 2;', 'const h = 1;'), 'javascript');
    assert.deepStrictEqual(outline(r.symbols), { 'function f@0-0': {}, 'function g@1-2': {} });
  });

  it('brace：宣告式（多載）以分號結束', () => {
    const r = detect(lines('export function a(x: string): void;', 'export function a(x: any) {', '}'), 'typescript');
    assert.deepStrictEqual(
      r.symbols.map((s) => `${s.name}@${s.startLine}-${s.endLine}`),
      ['a@0-0', 'a@1-2'],
    );
  });

  it('indent：縮排結束、空行與註解不影響、多行參數', () => {
    const r = detect(
      lines(
        'def a(',
        '    x,',
        '    y,',
        '):',
        '    z = 1',
        '',
        '    # comment',
        '    return z',
        '',
        'def b(): return 1',
      ),
      'python',
    );
    assert.deepStrictEqual(outline(r.symbols), { 'function a@0-7': {}, 'function b@9-9': {} });
  });

  it('pair：巢狀成對標籤', () => {
    const r = detect(
      lines(
        '{% block a %}',
        '  {% block b %}x{% endblock %}',
        '  {% block c %}',
        '  {% endblock c %}',
        '{% endblock %}',
      ),
      'html',
    );
    assert.deepStrictEqual(outline(r.symbols), {
      'block a@0-4': { 'block b@1-1': {}, 'block c@2-3': {} },
    });
    assert.strictEqual(r.symbols[0].children[1].path, 'a.c');
  });

  it('pair：沒有結束標籤時只算一行', () => {
    const r = detect(lines('{% block a %}', 'x'), 'html');
    assert.deepStrictEqual(outline(r.symbols), { 'block a@0-0': {} });
  });

  it('blockEnd：配對關鍵字區塊，略過括號內索引的 end 與多行 Lambda 的 End Function', () => {
    const mat = detect(
      lines(
        'function y = f(a)',
        '  if a(end) > 0',
        '    y = a(1:end);',
        '  end',
        'end',
        'function z = g(b)',
        '  z = b;',
      ),
      'matlab',
    );
    assert.deepStrictEqual(outline(mat.symbols), { 'function f@0-4': {}, 'function g@5-6': {} });

    const jl = detect(
      lines(
        'function run(xs)',
        '  v = xs[begin:end]',
        '  map(v) do x',
        '    x + 1',
        '  end',
        'end',
      ),
      'julia',
    );
    assert.deepStrictEqual(outline(jl.symbols), { 'function run@0-5': {} });

    const vb = detect(
      lines(
        'Public Function Calc() As Integer',
        '    Dim fn = Function(x As Integer)',
        '        Return x + 1',
        '    End Function',
        '    Return fn(1)',
        'End Function',
      ),
      'vb',
    );
    assert.deepStrictEqual(outline(vb.symbols), { 'function Calc@0-5': {} });
  });

  it('embedded：<script> 內套用 JS 規則，行號以整份檔案計算', () => {
    const r = detect(
      lines(
        '{% block scripts %}',
        '<script>',
        '  function init() {',
        '    // {% block nope %}',
        '  }',
        '</script>',
        '<script src="x.js"></script>',
        '{% endblock %}',
      ),
      'html',
    );
    assert.deepStrictEqual(outline(r.symbols), { 'block scripts@0-7': { 'function init@2-4': {} } });
    const init = r.symbols[0].children[0];
    assert.strictEqual(init.nameLine, 2);
    assert.strictEqual(init.nameStartCol, 11);
  });

  it('within：不符合的節點移除，子節點往上接', () => {
    const r = detect(lines('def a():', '    def b():', '        pass', 'class C:', '    def m(self):', '        pass'), 'python');
    assert.deepStrictEqual(outline(r.symbols, false), {
      'function a': { 'function b': {} },
      'class C': { 'method m': {} },
    });
  });

  it('同一個名稱位置只保留一筆', () => {
    const r = detect(lines('class C:', '    def m(self):', '        pass'), 'python');
    assert.strictEqual(r.symbols[0].children.length, 1);
    assert.strictEqual(r.symbols[0].children[0].kind, 'method');
    assert.strictEqual(r.symbols[0].children[0].path, 'C.m');
  });

  it('名稱位置（跳轉用）正確', () => {
    const r = detect('  async def run_job(self):\n    pass', 'python');
    const s = r.symbols[0];
    assert.strictEqual(s.nameLine, 0);
    assert.strictEqual(s.nameStartCol, 12);
    assert.strictEqual(s.nameEndCol, 19);
  });

  it('規則錯誤：回報但不影響其他規則', () => {
    const rules: DetectionRule[] = [
      { id: 'bad-regex', languages: ['python'], pattern: '(?<name>[', kind: 'function', body: 'line' },
      { id: 'no-name', languages: ['python'], pattern: 'def (\\w+)', kind: 'function', body: 'line' },
      { id: 'no-end', languages: ['python'], pattern: 'x(?<name>\\w+)', kind: 'block', body: 'pair' },
      { id: 'ok', languages: ['python'], pattern: '^def (?<name>\\w+)', kind: 'function', body: 'line' },
    ];
    const r = detectSymbols('def a():\n  pass', 'python', rules);
    assert.deepStrictEqual(
      r.errors.map((e) => e.ruleId),
      ['bad-regex', 'no-name', 'no-end'],
    );
    assert.deepStrictEqual(outline(r.symbols, false), { 'function a': {} });
  });

  it('isApplicable 可排除規則（例如 include glob 不符）', () => {
    const src = '{% block a %}{% endblock %}';
    assert.strictEqual(detect(src, 'html').symbols.length, 1);
    const r = detectSymbols(src, 'html', BUILTIN_RULES, { isApplicable: (rule) => !rule.include });
    assert.strictEqual(r.symbols.length, 0);
  });

  it('停用的規則不比對', () => {
    const rules = mergeRules(BUILTIN_RULES, [], ['py-def', 'py-method']);
    assert.strictEqual(detectSymbols('def a():\n  pass', 'python', rules).symbols.length, 0);
  });

  it('findInnermost：找出最內層的符號', () => {
    const r = detect(lines('class C:', '    def m(self):', '        x = 1', '', 'y = 2'), 'python');
    assert.strictEqual(findInnermost(r.symbols, 2)?.path, 'C.m');
    assert.strictEqual(findInnermost(r.symbols, 0)?.path, 'C');
    assert.strictEqual(findInnermost(r.symbols, 4), undefined);
  });

  it('heading：下一段落有縮排時，前一段落不會重疊到它那一行', () => {
    const rules: DetectionRule[] = [
      { id: 'sec', languages: ['plaintext'], pattern: '^[ \\t]*:(?<name>\\w+)', kind: 'block', body: 'heading' },
    ];
    const src = lines(':first', '  line1', '', '   ', '  :second', '  line2', '', '');
    const want = { 'block first@0-3': {}, 'block second@4-6': {} };
    assert.deepStrictEqual(outline(detectSymbols(src, 'plaintext', rules).symbols), want);
    assert.deepStrictEqual(outline(detectSymbols(src.replace(/\n/g, '\r\n'), 'plaintext', rules).symbols), want, 'CRLF');
  });

  it('SQL 多組 DELIMITER 切換：以二分搜尋取得各位置有效分隔符號並正確切分預存程序', () => {
    const src = lines(
      'CREATE PROCEDURE p0()',
      'BEGIN',
      '  SELECT 1;',
      'END;',
      'DELIMITER //',
      'CREATE PROCEDURE p1()',
      'BEGIN',
      '  SELECT 1;',
      '  SELECT 2;',
      'END//',
      'DELIMITER $$',
      'CREATE PROCEDURE p2()',
      'BEGIN',
      '  SELECT 3;',
      'END$$',
      'DELIMITER ;',
      'CREATE VIEW v1 AS SELECT 1;',
    );
    assert.deepStrictEqual(outline(detect(src, 'sql').symbols), {
      'function p0@0-3': {},
      'function p1@5-9': {},
      'function p2@11-14': {},
      'block v1@16-16': {},
    });
  });

  it('HTML 多個內嵌 script 區塊與前後規則遮罩語意保留', () => {
    const src = lines(
      '{% block main %}',
      '<script>',
      '  function a() {',
      '    // {% block hidden_a %}',
      '  }',
      '</script>',
      '<script>',
      '  function b() {',
      '    const s = "{% block hidden_b %}";',
      '  }',
      '</script>',
      '{% endblock %}',
    );
    assert.deepStrictEqual(outline(detect(src, 'html').symbols), {
      'block main@0-11': {
        'function a@2-4': {},
        'function b@7-9': {},
      },
    });
  });

  it('Markdown 多層標題以堆疊計算結束行（含深層回退與 CRLF）', () => {
    const src = lines('# A', 'a1', '## A1', 'a11', '### A1a', 'a1a1', '## A2', 'a21', '# B', 'b1');
    const want = {
      'heading A@0-7': {
        'heading A1@2-5': { 'heading A1a@4-5': {} },
        'heading A2@6-7': {},
      },
      'heading B@8-9': {},
    };
    assert.deepStrictEqual(outline(detect(src, 'markdown').symbols), want);
    assert.deepStrictEqual(outline(detect(src.replace(/\n/g, '\r\n'), 'markdown').symbols), want, 'CRLF');
  });
});

describe('renderNameTemplate 名稱樣板', () => {
  it('群組、轉大寫、預設值，並整理空白', () => {
    assert.strictEqual(renderNameTemplate('${type:upper|AJAX} ${url}', { type: 'get', url: '/x' }), 'GET /x');
    assert.strictEqual(renderNameTemplate('${type:upper|AJAX} ${url}', { url: '/x' }), 'AJAX /x');
    assert.strictEqual(renderNameTemplate('${a}${b}  ${c}', { b: 'B' }), 'B');
    assert.strictEqual(renderNameTemplate('fixed', {}), 'fixed');
  });
});

describe('mergeRules 合併規則', () => {
  const base: DetectionRule[] = [
    { id: 'a', languages: ['python'], pattern: 'a(?<name>x)', kind: 'function', body: 'line' },
    { id: 'b', languages: ['python'], pattern: 'b(?<name>x)', kind: 'function', body: 'line' },
  ];

  it('同 id 覆蓋內建規則的欄位', () => {
    const r = mergeRules(base, [{ ...base[0], kind: 'class' }], []);
    assert.strictEqual(r.find((x) => x.id === 'a')?.kind, 'class');
  });

  it('使用者新增的規則加在後面', () => {
    const r = mergeRules(base, [{ id: 'c', languages: ['go'], pattern: '(?<name>x)', kind: 'function', body: 'line' }], []);
    assert.deepStrictEqual(r.map((x) => x.id), ['a', 'b', 'c']);
  });

  it('disabledRules 關閉規則', () => {
    const r = mergeRules(base, [], ['b']);
    assert.strictEqual(r.find((x) => x.id === 'b')?.enabled, false);
  });
});

describe('名稱寫在兩行、檔案用 CRLF', () => {
  it('名稱的結尾不包含換行字元', () => {
    const [found] = detect('bool Foo::\r\n  bar(int x) {}\r\n', 'cpp').symbols;
    assert.deepStrictEqual([found.name, found.nameLine, found.nameStartCol, found.nameEndCol], ['Foo::bar', 0, 5, 10]);
  });
});

describe('宣告還沒打完時，不會吃掉下一個宣告', () => {
  const cases: [string, string[], string[]][] = [
    ['java', ['class A', 'class B {', '  void a(', '    int x)', '', '  @Override', '  void b() {', '  }', '}'], ['A 1-1', 'B 2-9', 'B.a 3-4', 'B.b 7-8']],
    ['csharp', ['class A : B', 'class C {', '  void a()', '', '  int b() =>', '', '  void c() {', '  }', '}'], ['A 1-1', 'C 2-9', 'C.a 3-3', 'C.b 5-5', 'C.c 7-8']],
    ['php', ['<?php', 'class A', 'class B {', '  function a()', '', '  function b() {', '  }', '}', 'function c()', 'function d() {', '}'], ['A 2-2', 'B 3-8', 'B.a 4-4', 'B.b 6-7', 'c 9-9', 'd 10-11']],
    ['rust', ['fn a()', '', 'fn b() {', '}', 'struct C', '', 'fn d() {', '}', 'impl E', 'fn f() {', '}'], ['a 1-1', 'b 3-4', 'C 5-5', 'd 7-8', 'f 10-11']],
    ['cpp', ['class A : B {', '  void a()', '', '  void b() {', '  }', '};', 'void c()', '', 'static int', 'd() {', '}'], ['A 1-6', 'A.a 2-2', 'A.b 4-5', 'c 7-7', 'd 9-11']],
    ['dart', ['class A extends B', 'class C {', '}'], ['A 1-1', 'C 2-3']],
    ['groovy', ['class A', 'class B {', '  void b() {', '  }', '}'], ['A 1-1', 'B 2-5', 'B.b 3-4']],
    ['typescript', ['class A', 'class B extends', 'abstract class C {', '  b() {', '  }', '}'], ['A 1-1', 'B 2-2', 'C 3-6', 'C.b 4-5']],
    ['javascript', ['const a = () =>', '', 'const b = (x) =>', '', 'export const c = () => {', '};', 'const d = () =>', '  e(1)'], ['a 1-1', 'b 3-3', 'c 5-6', 'd 7-8']],
    ['glsl', ['void a()', '', 'void b() {', '}'], ['a 1-1', 'b 3-4']],
    ['proto', ['service A {', '  rpc B (C) returns (D)', '  rpc E (F) returns (G) {}', '}'], ['A 1-4', 'A.B 2-2', 'A.E 3-3']],
    ['python', ['def a(x)', 'def b(', '  y):', '  pass', 'class C', 'class D:', '  pass', 'def e(x) \\', '  -> F:', '  pass'], ['a 1-1', 'b 2-4', 'C 5-5', 'D 6-7', 'e 8-10']],
    ['gdscript', ['func a()', 'func b():', '\tpass'], ['a 1-1', 'b 2-3']],
  ];

  it('每種語言的下一個宣告都留在原本的層次', () => {
    for (const [languageId, code, expected] of cases) {
      assert.deepStrictEqual(ranges(languageId, ...code), expected, languageId);
    }
  });

  it('內容還沒打完的類別，裡面的函式仍然在類別裡；用函式當值的寫法不變', () => {
    assert.deepStrictEqual(ranges('java', 'class A {', '  void b() {', '    c();'), ['A 1-3', 'A.b 2-3']);
    assert.deepStrictEqual(ranges('javascript', 'const a =', '  function b() {', '  };', 'module.exports = {', '  c:', '    function d() {', '    },', '};'), ['a 1-3', 'a.b 2-3', 'c 5-7', 'c.d 6-7']);
    assert.deepStrictEqual(ranges('cpp', 'template <class T>', 'class A', '  : public B<T>', '{', '  A() : b{1}, c{} {}', '};', 'struct D f(int x)', '{', '}'), ['A 2-6', 'A.A 5-5', 'f 7-9']);
  });

  it('還沒打完的方法後面是建構子', () => {
    for (const languageId of ['java', 'csharp']) {
      assert.deepStrictEqual(ranges(languageId, 'class Foo {', '  void unfinished()', '', '  Foo() {', '  }', '}'), ['Foo 1-6', 'Foo.unfinished 2-2', 'Foo.Foo 4-5'], languageId);
    }
    assert.deepStrictEqual(ranges('cpp', 'class Foo {', '  void unfinished()', '', '  Foo() {', '  }', '};'), ['Foo 1-6', 'Foo.unfinished 2-2', 'Foo.Foo 4-5']);
  });

  it('還沒打完的宣告，參數裡有箭頭', () => {
    assert.deepStrictEqual(ranges('php', '<?php', 'class C {', "  function a($x = ['k' => 1])", '', '  function b() {', '  }', '}'), ['C 2-7', 'C.a 3-3', 'C.b 5-6']);
    assert.deepStrictEqual(ranges('csharp', 'class C {', '  void a(Func<int> f = () => 1)', '', '  void b() {', '  }', '  int c() => d(() => {', '    int e() { return 1; }', '  });', '}'), ['C 1-9', 'C.a 2-2', 'C.b 4-5', 'C.c 6-8']);
  });

  it('標頭的括號還沒打完，下一個類別不會被吃掉', () => {
    assert.deepStrictEqual(ranges('csharp', 'class A(int x', 'class B) {', '}'), ['A 1-2', 'B 2-3']);
    assert.deepStrictEqual(ranges('java', 'record A(int x', 'class B) {', '}'), ['A 1-2', 'B 2-3']);
    assert.deepStrictEqual(ranges('javascript', 'class A extends f(1', 'class B) {', '}'), ['A 1-2', 'B 2-3']);
  });

  it('內部類別與方法都還沒打完，外層的建構子仍然在外層', () => {
    for (const unfinished of [['  class B', '  void unfinished()'], ['  void unfinished()', '  class B'], ['  class B', '  class D']]) {
      const [first, second] = unfinished.map((line) => line.trim().replace('()', '').split(' ')[1]);
      for (const languageId of ['java', 'csharp']) {
        assert.deepStrictEqual(ranges(languageId, 'class A {', ...unfinished, '', '  A() {', '  }', '}'), ['A 1-7', `A.${first} 2-2`, `A.${second} 3-3`, 'A.A 5-6'], `${languageId} ${first} ${second}`);
      }
    }
  });

  it('父類別或基底呼叫寫在下一行，名稱又和外層類別相同時，不是建構子', () => {
    assert.deepStrictEqual(ranges('java', 'class A {', '  static class B extends', '      A {', '    B() {', '    }', '  }', '  class C implements D,', '      A {', '  }', '}'), ['A 1-10', 'A.B 2-6', 'A.B.B 4-5', 'A.C 7-9']);
    assert.deepStrictEqual(ranges('csharp', 'class A {', '  class B(int x) :', '      A(x) {', '    void C() {', '    }', '  }', '}'), ['A 1-7', 'A.B 2-6', 'A.B.C 4-5']);
  });

  it('public: 等標籤後面的建構子，不會被上面還沒打完的方法吃掉', () => {
    for (const label of ['public:', 'private:', 'protected :', 'signals:', 'public slots:']) {
      assert.deepStrictEqual(ranges('cpp', 'class A {', '  void unfinished()', '', label, '  A() {', '  }', '};'), ['A 1-7', 'A.unfinished 2-2', 'A.A 5-6'], label);
    }
  });

  it('父類別前面有註記，又寫在下一行', () => {
    for (const header of [['  static class B extends @Nullable', '      A {'], ['  static class B extends', '      @Nullable A {'], ['  static class B extends @Size(max = 1) @Nullable', '      A {']]) {
      assert.deepStrictEqual(ranges('java', 'class A {', ...header, '    B() {', '    }', '  }', '}'), ['A 1-7', 'A.B 2-6', 'A.B.B 4-5'], header[1]);
    }
    assert.deepStrictEqual(ranges('java', 'class A {', '  void unfinished()', '', '  @Inject', '  A() {', '  }', '  void unfinished2()', '', '  @Inject A(int a) {', '  }', '}').filter((r) => !r.startsWith('A 1')), ['A.unfinished 2-2', 'A.A 5-6', 'A.unfinished2 7-7', 'A.A 9-10']);
  });

  it('屬性或註記的參數跨行，宣告接在同一行', () => {
    assert.deepStrictEqual(ranges('csharp', 'class A {', '  [B(', '    1)] public void C() {', '  }', '  [B(1,', '    2)]', '  public int D() => 1;', '}', '[B(', '  1)] class E {', '}'), ['A 1-8', 'A.C 2-4', 'A.D 7-7', 'E 9-11']);
    assert.deepStrictEqual(ranges('php', '<?php', 'class A {', '  #[B(', '    1', '  )] public function c() {', '  }', '}', '#[B(', '  [1]', ')] class E {', '}', '#[B(1', ')] function f() {', '}'), ['A 2-7', 'A.c 3-6', 'E 8-11', 'f 12-14']);
    assert.deepStrictEqual(ranges('rust', '#[a(', '  b', ')] fn c() {', '}', '#[a(', '  [b]', ')] pub struct E {', '}'), ['c 1-4', 'E 5-8']);
    assert.deepStrictEqual(ranges('cpp', '[[nodiscard(', '  "a")]] int d() {', '}', '__attribute__((', '  a)) int c() {', '}'), ['d 1-3', 'c 5-6']);
  });

  it('標頭少了左大括號、右大括號還在時，範圍到右大括號', () => {
    for (const languageId of ['java', 'csharp']) {
      assert.deepStrictEqual(ranges(languageId, 'class A', '  int x;', '  void b() {', '  }', '  void c() {', '  }', '}', 'class D {', '}'), ['A 1-7', 'A.b 3-4', 'A.c 5-6', 'D 8-9'], languageId);
      assert.deepStrictEqual(ranges(languageId, 'class A {', '  class B', '    void b() {', '    }', '  }', '  void c() {', '  }', '}').slice(0, 3), ['A 1-5', 'A.B 2-5', 'A.B.b 3-4'], languageId);
    }
    assert.deepStrictEqual(ranges('php', '<?php', 'class A', '  function b() {', '  }', '  function c() {', '  }', '}'), ['A 2-7', 'A.b 3-4', 'A.c 5-6']);
  });

  it('已經寫完、沒有大括號的類別跨行時，不會因為後面少了左大括號而變長', () => {
    const csharp = (...header: string[]) => ranges('csharp', ...header, 'class B', '{', '  void M()', '    Go();', '  }', '}').slice(0, 2);
    assert.deepStrictEqual(csharp('record A(', '  int X,', '  int Y);'), ['A 1-3', 'B 4-8']);
    assert.deepStrictEqual(csharp('record A(int X)', '  : C(X),', '  D;'), ['A 1-3', 'B 4-8']);
    assert.deepStrictEqual(csharp('record A<T>(T X)', '  where T :', '  class;'), ['A 1-3', 'B 4-8']);
    const rust = (...header: string[]) => ranges('rust', ...header, 'mod b {', '  fn c', '    d();', '  }', '}', 'fn e() {', '}').filter((found) => /^[Ae] /.test(found));
    assert.deepStrictEqual(rust('struct A(', '  u8,', ');'), ['A 1-3', 'e 9-10']);
    assert.deepStrictEqual(rust('struct A<T>', 'where', '  T: Copy,', '  T: Clone;'), ['A 1-4', 'e 10-11']);
    assert.deepStrictEqual(rust('struct A<T>(T)', 'where', '  T: Copy', '    + Clone;'), ['A 1-4', 'e 10-11']);
    assert.deepStrictEqual(rust('struct A<', '  T,', '>(T);'), ['A 1-3', 'e 9-10']);
  });

  it('標頭少了左大括號、第一個成員跨行時，範圍到右大括號', () => {
    for (const languageId of ['java', 'csharp']) {
      assert.deepStrictEqual(ranges(languageId, 'class A', '  int x =', '    5;', '  void b() {', '  }', '}'), ['A 1-6', 'A.b 4-5'], languageId);
    }
    assert.deepStrictEqual(ranges('csharp', 'record A(', '  int X)', '  int y;', '  void B() {', '  }', '}'), ['A 1-6', 'A.B 4-5']);
    assert.deepStrictEqual(ranges('rust', 'trait A', 'where', '  Self: Sized', '  fn b();', '  fn c() {', '  }', '}'), ['A 1-7', 'A.c 5-6']);
  });

  it('裡面的類別少了右大括號時，外層的建構子照樣列出', () => {
    for (const languageId of ['java', 'csharp']) {
      assert.deepStrictEqual(ranges(languageId, 'class Outer {', '  class Inner {', '    int x;', '', '  Outer() {', '  }', '}').filter((found) => found.includes('.Outer')), ['Outer.Inner.Outer 5-6'], languageId);
    }
  });

  it('方法還沒打完時，不會因為別的地方多了右大括號而吃掉同一層的下一個方法', () => {
    const others = ['}', 'class B {', '  void c() {}', '}}'];
    for (const languageId of ['java', 'csharp']) {
      assert.deepStrictEqual(ranges(languageId, 'class A {', '  void a()', '  void b() {', '  }', ...others), ['A 1-5', 'A.a 2-2', 'A.b 3-4', 'B 6-8', 'B.c 7-7'], languageId);
      assert.deepStrictEqual(ranges(languageId, 'class A', '  int x;', 'class B {', '}', '}'), ['A 1-2', 'B 3-4'], languageId);
      assert.deepStrictEqual(ranges(languageId, 'class A {', '  class B', '    int x;', '}', '}'), ['A 1-4', 'A.B 2-3'], languageId);
    }
    assert.deepStrictEqual(ranges('rust', 'fn a()', 'fn b() {', '}', '}'), ['a 1-1', 'b 2-3']);
  });

  it('多行的 record 寫完後，不會因為檔案後面多了右大括號而吃掉後面的類別', () => {
    assert.deepStrictEqual(ranges('csharp', 'namespace N {', '  public record Point(', '    int X,', '    int Y', '  );', '  class Other {', '    void M() {}', '  }', '}', '}'), ['N 1-9', 'N.Point 2-5', 'N.Other 6-8', 'N.Other.M 7-7']);
  });

  it('多出大量右大括號時不會變慢', () => {
    const start = performance.now();
    const strays = '}\n'.repeat(200_000);
    for (const [languageId, unfinished] of [['csharp', 'record R(\n  int a\n);\n'], ['java', 'class A\n  void m() {}\n'], ['java', 'void m()\n']]) {
      detect(`${strays}${unfinished.repeat(20_000)}}\n`, languageId);
    }
    assert.ok(performance.now() - start < 4000, `花了 ${Math.round(performance.now() - start)} 毫秒`);
  }).timeout(120_000);
});
