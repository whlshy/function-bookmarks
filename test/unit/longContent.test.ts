import * as assert from 'assert';
import { LANGUAGES } from '../../src/detection/languages';
import { DetectedSymbol } from '../../src/detection/types';
import { detect, DEFAULT_RULES } from './helpers';

const flat = (list: readonly DetectedSymbol[]): DetectedSymbol[] => list.flatMap((s) => [s, ...flat(s.children)]);
const ranges = (languageId: string, text: string, rules = DEFAULT_RULES) => flat(detect(text, languageId, rules).symbols).map((s) => `${s.path} ${s.startLine + 1}-${s.endLine + 1}`);
const many = (line: string) => `${line}\n`.repeat(400);

describe('很長的內容', () => {
  it('函式內容或參數超過幾千字時，範圍照樣到真正的結尾', () => {
    assert.deepStrictEqual(ranges('typescriptreact', `const App = () => (\n${many('  <div className="abcdefgh">hello</div>')});\nfunction b() {\n}\n`), ['App 1-402', 'b 403-404']);
    assert.deepStrictEqual(ranges('typescript', `const a = () => [\n${many("  'abcdefghijkl',")}];\nfunction b() {\n}\n`), ['a 1-402', 'b 403-404']);
    assert.deepStrictEqual(ranges('typescript', `function a(\n${many('  parameterNumber: string,')}) {\n  return 1;\n}\nfunction b() {\n}\n`), ['a 1-404', 'b 405-406']);
    assert.deepStrictEqual(ranges('kotlin', `fun a() = listOf(\n${many('  "abcdefghijkl",')})\nfun b() {\n}\n`), ['a 1-402', 'b 403-404']);
    assert.deepStrictEqual(ranges('scala', `def a = List(\n${many('  "abcdefghijkl",')})\ndef b =\n  1\n`), ['a 1-402', 'b 403-404']);
    assert.deepStrictEqual(ranges('scala', `def a = """\n${many('abcdefghijkl')}"""\ndef b =\n  1\n`), ['a 1-402', 'b 403-404']);
    assert.deepStrictEqual(ranges('python', `def a(\n${many('    parameter_number: str,')}):\n    return 1\ndef b():\n    pass\n`), ['a 1-403', 'b 404-405']);
    assert.deepStrictEqual(ranges('julia', `f(x) = [\n${many('  1111111111,')}]\nfunction g()\nend\n`), ['f 1-402', 'g 403-404']);
    assert.deepStrictEqual(ranges('julia', `f(x) = """\n${many('text text text')}"""\nfunction g()\nend\n`), ['f 1-402', 'g 403-404']);
    assert.deepStrictEqual(ranges('typescript', `const q = () => \`\n${many('select 1 from t')}\`;\nfunction b() {\n}\n`), ['q 1-402', 'b 403-404']);
  });

  it('箭頭函式的運算式換行後以點或運算子接續時，範圍包含接續的行', () => {
    assert.deepStrictEqual(ranges('typescript', 'const f = (x) =>\n  x\n    .filter(Boolean)\n    .map(String);\nconst g = () => 1;\n'), ['f 1-4', 'g 5-5']);
    assert.deepStrictEqual(ranges('typescript', 'const f = (x) =>\n  x > 1\n    ? a\n    : b;\nconst g = () => 1;\n'), ['f 1-4', 'g 5-5']);
    assert.deepStrictEqual(ranges('typescript', 'const f = (x) =>\n  x &&\n  // why\n  y\n    ?.z || w\nconst g = () => 1\n'), ['f 1-5', 'g 6-6']);
    assert.deepStrictEqual(ranges('typescript', 'const f = (x) => x\n\nconst g = () => 1\n...rest\n'), ['f 1-1', 'g 3-3']);
    assert.deepStrictEqual(ranges('csharp', 'class A {\n  int B() => list\n    .Where(x => x)\n    .Count();\n  int C() => 1;\n}\n'), ['A 1-6', 'A.B 2-4', 'A.C 5-5']);
  });

  it('一行裡有超長的註解或空白時不會卡住，位置也不變', () => {
    const gap = ' '.repeat(60_000);
    const start = performance.now();
    for (const languageId of new Set(LANGUAGES.flatMap((l) => l.rules.flatMap((r) => r.languages)))) {
      detect(`${gap}x\nclass A${gap}-\nfunction${gap}/\nconst a${gap}x\n# a${gap}b\n`, languageId);
    }
    detect(`function a() {}\n/* ${'計算('.repeat(60_000)}`, 'typescript');
    detect(`function a() {}\n//# sourceMappingURL=data:application/json;base64,${'abcd'.repeat(60_000)}\n`, 'typescript');
    assert.ok(performance.now() - start < 10_000, `花了 ${Math.round(performance.now() - start)} 毫秒`);

    const text = `function${gap}a${gap}(x)${gap}{ }${gap};\nfoo();\n${gap}function b() {\n}\n`;
    const [a, b] = detect(text, 'typescript').symbols;
    assert.deepStrictEqual([a.name, a.nameStartCol, a.nameEndCol, a.startOffset, a.endOffset], ['a', 60_008, 60_009, 0, text.indexOf('{ }') + 3]);
    assert.deepStrictEqual([b.name, b.startLine, b.endLine, b.nameStartCol, b.startOffset], ['b', 2, 3, 60_009, text.indexOf('function b')]);
  }).timeout(20_000);

  it('運算式換行前是除號或比較符號時，範圍包含下一行', () => {
    assert.deepStrictEqual(ranges('typescript', 'const a = (x: number) => x /\n  y;\nconst b = (x: number) => x >\n  y;\nconst c = (x: number) => x <\n  y\nconst d = (s) => /a b$/\nconst e = (s) => s as Array<string>\nconst f = () => <div\n  a="b">\n  hi\n</div>;\n'), ['a 1-2', 'b 3-4', 'c 5-6', 'd 7-7', 'e 8-8', 'f 9-9']);
    assert.deepStrictEqual(ranges('typescriptreact', 'const f = () => <div\n  a="b">\n  hi {x}\n  <b/>\n</div>\nconst g = () => 1\n'), ['f 1-5', 'g 6-6']);
    assert.deepStrictEqual(ranges('csharp', 'class A {\n  int B(int x) => x /\n    2;\n}\n'), ['A 1-4', 'A.B 2-3']);
    assert.deepStrictEqual(ranges('kotlin', 'fun a(x: Int) = x /\n  2\nfun b() = x as List<Int>\nfun c() = 1\n'), ['a 1-2', 'b 3-3', 'c 4-4']);
    assert.deepStrictEqual(ranges('julia', `f(x) = x + # ${'z'.repeat(80)}\n  1\ng(x) = 2\n`), ['f 1-2', 'g 3-3']);
  });

  it('名稱裡有超長空白時，名稱與欄位位置都和原文相同', () => {
    const [heading] = detect(`# a${' '.repeat(250)}b\ntext\n`, 'markdown').symbols;
    assert.deepStrictEqual([heading.name.length, heading.nameEndCol - heading.nameStartCol], [252, 252]);
  });

  it('自訂規則遇到超長空白也不會卡住，成對的規則找得到結尾', () => {
    const gap = ' '.repeat(60_000);
    const rule = { id: 'own', languages: ['plaintext'], pattern: String.raw`^[ \t]*BEGIN[ \t]*[ \t]*(?<name>\w+)$`, end: String.raw`^[ \t]*[ \t]*END$`, kind: 'block' as const, body: 'pair' as const };
    const start = performance.now();
    assert.deepStrictEqual(ranges('plaintext', `BEGIN${gap}a\n${gap}x\nBEGIN${gap}/\n  BEGIN b\n${gap}END\nEND\nBEGIN c\nEND\n`, [rule]), ['a 1-6', 'a.b 4-5', 'c 7-8']);
    assert.ok(performance.now() - start < 2000);
  });
});

describe('標頭裡的大括號不是函式內容', () => {
  const text = (...lines: string[]) => `${lines.join('\n')}\n`;

  it('TypeScript 的物件型別', () => {
    for (const type of ['{ a: string }', 'Promise<{ a: string }>', 'x is { a: string }', '() => { a: string }', '1 | { a: 1 } | { b: 1 }[]', 'Map<string, { a: 1 }>', 'X extends 1 ? { a: 1 } : { b: 1 }', 'this is Y & {\n  a: string;\n}']) {
      const extra = type.split('\n').length - 1;
      assert.deepStrictEqual(ranges('typescript', text(`function f(): ${type} {`, '  return 1;', '}', 'class A {', `  m(): ${type} {`, '  }', '}')), [`f 1-${3 + extra}`, `A ${4 + extra}-${7 + 2 * extra}`, `A.m ${5 + extra}-${6 + 2 * extra}`], type);
    }
    assert.deepStrictEqual(ranges('typescript', text('class A extends B<{ a: string }> implements C<1, { b: 1 }> {', '  x() {', '  }', '}')), ['A 1-4', 'A.x 2-3']);
    assert.deepStrictEqual(ranges('typescript', text('const f = function (a): { b: 1 } {', '  return a;', '};', 'const g = (a: number) => (b: number) => {', '};')), ['f 1-3', 'g 4-5']);
  });

  it('Go 的 interface{} 與 struct{}', () => {
    assert.deepStrictEqual(ranges('go', text('func A() interface{} {', '  return 1', '}', 'func B(a int) map[string]struct{} {', '  return nil', '}', 'func (s *S) C() struct{ X int } {', '  return x', '}')), ['A 1-3', 'B 4-6', 'S.C 7-9']);
  });

  it('C++ 與 Dart 建構子的初始值、Rust 的常數參數、Scala 的結構型別', () => {
    assert.deepStrictEqual(ranges('cpp', text('class A {', '  A() : x{1}, y {2} {', '    f();', '  }', '  A(int) : z{1}', '  {', '  }', '  void g() {', '  }', '};', 'Foo::Foo() : x{1},', '    y{2} {', '  f();', '}')), ['A 1-10', 'A.A 2-4', 'A.A 5-7', 'A.g 8-9', 'Foo::Foo 11-14']);
    assert.deepStrictEqual(ranges('cpp', text('int f(int a = X{1}) noexcept(Y{}) {', '  return 1;', '}')), ['f 1-3']);
    assert.deepStrictEqual(ranges('dart', text('class A {', '  A({this.a = const {}}) : b = {}, c = <int>{}, super() {', '    f();', '  }', '  A.x() : b = {};', '  void d() {', '  }', '}')), ['A 1-8', 'A.A 2-4', 'A.A.x 5-5', 'A.d 6-7']);
    assert.deepStrictEqual(ranges('rust', text('fn a<const N: usize>() -> Foo<{ N + 1 }> {', '  1', '}', 'fn b() -> [u8; { 1 }] {', '  x', '}')), ['a 1-3', 'b 4-6']);
    assert.deepStrictEqual(ranges('scala', text('def f: { val x: Int } = {', '  1', '}', 'def g: A { type T = Int } =', '  2', 'def h = 3')), ['f 1-3', 'g 4-5', 'h 6-6']);
  });
});
