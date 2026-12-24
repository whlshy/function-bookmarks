import * as assert from 'assert';
import { DetectedSymbol } from '../../src/detection/types';
import { detect, ranges } from './helpers';

const flat = (list: readonly DetectedSymbol[]): DetectedSymbol[] => list.flatMap((s) => [s, ...flat(s.children)]);

describe('常見但複雜的函式寫法都偵測得到', () => {
  it('TypeScript 方法的參數裡有括號、裝飾器或跨行的回傳型別', () => {
    assert.deepStrictEqual(
      ranges(
        'typescript',
        'class A {',
        '  constructor(private a: () => void, @Inject(X) b: X) {',
        '  }',
        '  bar(a = b(c(d()))) {',
        '  }',
        '  foo(',
        '    a: number,',
        '    b: (x: () => void) => void,',
        '  ): void {',
        '  }',
        "  @HostListener('click', ['$event']) onClick(e) {",
        '  }',
        '  baz<T extends Array<Map<string, T>>>(x: T): Promise<',
        '    void',
        '  > {',
        '  }',
        '}',
        '@Injectable() export class B {',
        '}',
      ),
      ['A 1-17', 'A.constructor 2-3', 'A.bar 4-5', 'A.foo 6-10', 'A.onClick 11-12', 'A.baz 13-16', 'B 18-19'],
    );
    assert.deepStrictEqual(ranges('typescript', "describe('x', () => {", '  it(f(1), () => {', '  });', '  run(g(2));', '  if (a(b())) {', '  }', '});', 'foo(a(1))', '{', '}'), []);
  });

  it('TypeScript 變數的型別是函式時', () => {
    assert.deepStrictEqual(
      ranges('typescript', 'const a: (x: number) => void = (x) => {', '};', 'const b: () => void = function () {', '};', 'const c = (x: (y: () => void) => void) => {', '};', 'class A {', '  d: (x: number) => void = (x) => {', '  };', '}'),
      ['a 1-2', 'b 3-4', 'c 5-6', 'A 7-10', 'A.d 8-9'],
    );
  });

  it('TypeScript 的泛型參數有限制條件或跨行', () => {
    assert.deepStrictEqual(
      ranges('typescript', 'function a<T extends { x?: number }>(', '  b: T,', '): Foo<T & { y: 1 }> {', '}', 'const c = <T extends Array<any>, U>(', '  d: (...args: T) => U,', ') => {', '};', 'class A {', '  private e<', '    T extends', '      | B', '      | C', '  >(f: T): T {', '  }', '  g = <T>(h: () => T): T => {', '  };', '}', 'if (a <', '  b) {', '}', 'let i: (', '  x: number,', ') => void = function (x) {', '};'),
      ['a 1-4', 'c 5-8', 'A 9-18', 'A.e 10-15', 'A.g 16-17', 'i 22-25'],
    );
  });

  it('JavaScript 較少見的寫法：屬性有泛型參數、名稱在下一行、方法名稱是 return', () => {
    assert.deepStrictEqual(
      ranges('typescript', 'const a = {', '  b: <T extends X>(c: T) => {', '  },', '  return(value) {', '  },', '};', 'function', '  c', '  (d) {', '}', 'function* e() {', '}', 'x(function (f) {', '});', 'if (a) {', '}', 'for (b) {', '}', 'try {', '}', 'catch (c) {', '}'),
      ['b 2-3', 'return 4-5', 'c 7-10', 'e 11-12'],
    );
  });

  it('回傳或傳入的箭頭函式寫了回傳型別時，不會被當成名稱是 return 或 async 的方法', () => {
    assert.deepStrictEqual(
      ranges('typescript', 'function a() {', '  return (x: number): number => {', '  };', '}', 'function b() {', '  return <T>(x: T): Promise<T> => {', '  };', '}', 'app.get(', '  async (x): Promise<void> => {', '  },', ');', 'class C {', '  async(x): () => { y: 1 } {', '  }', '}'),
      ['a 1-4', 'b 5-8', 'C 13-16', 'C.async 14-15'],
    );
  });

  it('運算式裡的大括號不是函式內容', () => {
    assert.deepStrictEqual(ranges('typescript', 'const a = (x) => x', '  ? `[${x}]`', '  : `${x}`;', 'const b = (x) => foo({ x })', '  .bar({', '    x,', '  });', 'const c = (x) => (y) => {', '};'), ['a 1-3', 'b 4-7', 'c 8-9']);
    assert.deepStrictEqual(ranges('kotlin', 'fun a() = listOf(1).map {', '  it', '}.filter {', '  true', '}', 'fun b() {', '}'), ['a 1-5', 'b 6-7']);
  });

  it('Rust 的固定長度陣列', () => {
    assert.deepStrictEqual(ranges('rust', 'fn hash(data: &[u8; 32]) -> [u8; 32] {', '  x', '}', 'fn b(x: [[u8; 4]; 4]) {', '}', 'trait T {', '  fn c(x: [u8; 4]);', '  fn d() {', '  }', '}'), ['hash 1-3', 'b 4-5', 'T 6-10', 'T.d 8-9']);
  });

  it('C++ 的參數預設值是大括號；只有宣告的不算', () => {
    assert.deepStrictEqual(ranges('cpp', 'void f(const Opts& o = {}, int b = X{1}) {', '  g();', '}', 'void h(Opts o = {});', 'class A {', '  A(Opts o = {}) : o(o) {', '  }', '  A(Opts o = {}, int);', '};', 'A::B(X x = {}) {', '}'), ['f 1-3', 'A 5-9', 'A.A 6-7', 'A::B 10-11']);
  });

  it('C# 用箭頭寫的建構子', () => {
    assert.deepStrictEqual(ranges('csharp', 'class A {', '  public A(int x) => _x = x;', '  A() : this(1)', '    => Run();', '  void B() {', '    A(1);', '  }', '}'), ['A 1-8', 'A.A 2-2', 'A.A 3-4', 'A.B 5-7']);
  });

  it('Perl 的特殊變數、各種分隔符號與跨行的正規式，不會讓後面的函式消失', () => {
    const between = (...code: string[]) => ranges('perl', 'sub a {', ...code, '}', 'sub b {', '}');
    const samples: string[][] = [
      ['  local $" = ", ";', "  print $', $`;"],
      ['  $v =~ s,([\\"]),x{,g;', '  my @x = map { m,/, ? $_ : 1 } @y;'],
      ['  $x =~ s@{@"@; $x =~ s^"^{^;'],
      ['  $x =~ s\u0007"\u0007{\u0007;'],
      ['  return $x if /^ (\\d+)  # day {', '    \\s+ "', '  /x;'],
      ['  $hex =~ tr', '    {!"#}', '    { -_};'],
      ['  my $n = $h{a} / 2; my $m = $h{b} / 3; # }'],
      ['  return if -s ($file) && -s "$file";'],
      ['  my %h = (s => 1, y => 2, q => 3); $h{s} = $h{y}; $x->s(1);'],
    ];
    for (const code of samples) {
      assert.deepStrictEqual(between(...code), [`a 1-${code.length + 2}`, `b ${code.length + 3}-${code.length + 4}`], code.join(' '));
    }
    assert.deepStrictEqual(ranges('perl', 'sub limit : lvalue', '{', '  1', '}', 'sub c :prototype($) {', '}'), ['limit 1-4', 'c 5-6']);
  });

  it('TypeScript：回傳型別裡有大括號時，分得出方法、箭頭函式與三元運算', () => {
    const none: string[][] = [
      ['  return (x: number): { v: number } => {', '  };'],
      ['  app.get(', '    async (x): Promise<{ id: string }> => {', '    });'],
      ['  yield (x: number): { a: number } => {', '  };'],
      ['  return cond ?', '    typeof(x) : { a: 1 };'],
      ['  const x = cond ?', '    super(1) : { a: 1 };'],
      ['  const s = cond ?', '    bar(1) : baz({ b: 2 });'],
      ['  switch (x) {', '    case (1): {', '      break;', '    }', '  }'],
      ['  if (x)', '  {', '  }', '  catch (e) {', '  }'],
    ];
    for (const code of none) {
      assert.deepStrictEqual(ranges('typescript', 'function a() {', ...code, '}'), [`a 1-${code.length + 2}`], code.join(' '));
    }
    assert.deepStrictEqual(ranges('typescript', 'export', 'default (x: number): number => {', '  return x;', '};'), []);
    assert.deepStrictEqual(ranges('typescript', 'interface I {', '  foo(): { a: number };', '  bar: (x: number) => { b: 1 };', '}', 'abstract class A {', '  abstract bar(): { b: string };', '}', 'type T = {', '  c: () => { d: 1 };', '};'), ['A 5-7']);
    assert.deepStrictEqual(ranges('typescript', 'class R {', '  delete(id: string): () => { ok: boolean } {', '  }', '  catch(f: () => void) {', '  }', '  if(): x is { a: 1 }', '  {', '  }', '  foo()', '  {', '  }', '  function', '  bar() {', '  }', '}', 'const o = {', '  catch() {},', '  for(x) {', '  },', '};'), ['R 1-15', 'R.delete 2-3', 'R.catch 4-5', 'R.if 6-8', 'R.foo 9-11', 'R.bar 13-14', 'catch 17-17', 'for 18-19']);
  });

  it('程式打到一半、少了幾行時，if、for、catch 不會變成方法', () => {
    const names = (...lines: string[]) => flat(detect(lines.join('\n'), 'typescript').symbols).map((s) => s.name);
    assert.deepStrictEqual(names('class A {', '    if (x) {', '    }', '    for (const y of z) {', '    }', '    if(a.b){', '    }', '    while(!c){', '    }', '    try {', '    }', '    catch (e) {', '    }', '  }', '}'), ['A']);
  });

  it('TypeScript：箭頭函式的回傳型別也是函式，或等號後面換行', () => {
    assert.deepStrictEqual(ranges('typescript', 'const f = (x: number): (() => void) => {', '};', 'const g = (x): () => void => {', '};', 'const o = {', '  f: <T>(x: T): () => void => {', '  },', '};', 'const h =', '  (a) =>', '  (b) => {', '  };', 'const i: Foo<{ a: 1 }> =', '  async function () {', '  };'), ['f 1-2', 'g 3-4', 'f 6-7', 'h 9-12', 'i 13-15']);
  });

  it('物件屬性裡沒有大括號的箭頭函式刻意不偵測，避免表格欄位設定塞滿側邊欄', () => {
    assert.deepStrictEqual(ranges('typescriptreact', 'const columns = [', '  {', '    sorter: (a, b) => a.name - b.name,', '    render: (value) => <b>{value}</b>,', '    onCell: (row) => {', '    },', '  },', '];'), ['onCell 5-6']);
  });

  it('多一個或少一個中括號時，方法還是偵測得到', () => {
    assert.deepStrictEqual(ranges('typescript', 'class A {', '  foo(x = a[]], y = 1) {', '  }', '  bar(x = [1) {', '  }', '}'), ['A 1-6', 'A.foo 2-3', 'A.bar 4-5']);
  });

  it('Java 與 C# 的 record、主要建構子裡的方法都在', () => {
    assert.deepStrictEqual(ranges('java', 'public record Point(int x, int y) {', '  public Point {', '  }', '  public int sum() {', '  }', '}'), ['Point 1-6', 'Point.Point 2-3', 'Point.sum 4-5']);
    assert.deepStrictEqual(ranges('csharp', 'public record Point(int X, int Y) {', '  public int Sum() {', '  }', '}', 'public class B(int x) {', '  public (int a, int b) Pair() => (1, 2);', '  List<(int, string)> C() {', '  }', '}'), ['Point 1-4', 'Point.Sum 2-3', 'B 5-9', 'B.Pair 6-6', 'B.C 7-8']);
  });

  it('Java 與 C# 的建構子要和類別同名；類別改名時，還沒改名但有修飾字的照樣列出', () => {
    for (const languageId of ['java', 'csharp']) {
      assert.deepStrictEqual(ranges(languageId, 'class A {', '  A(int x) {', '  }', '  NotA(int x) {', '  }', '  public Old(int x) {', '  }', '}'), ['A 1-8', 'A.A 2-3', 'A.Old 6-7'], languageId);
    }
  });

  it('Java 的巢狀泛型、回傳型別前的註解；註解類別的預設值不是內容', () => {
    assert.deepStrictEqual(ranges('java', 'class A {', '  public <T extends List<String>> T foo(T x) {', '  }', '  public <T extends List<String>> A(T x) {', '  }', '  public @Nullable String bar() {', '  }', '}', '@interface B {', '  String[] value() default {};', '}'), ['A 1-8', 'A.foo 2-3', 'A.A 4-5', 'A.bar 6-7', 'B 9-11']);
  });

  it('Kotlin 的巢狀泛型，以及大括號前有很長的註解', () => {
    assert.deepStrictEqual(ranges('kotlin', 'fun <T : Comparable<T>> List<T>.sortedCopy(): List<T> {', '}', 'fun Map<String, List<Int>>.b() {', '}', 'fun c()', `// ${'x'.repeat(300)}`, '{', '}'), ['sortedCopy 1-2', 'b 3-4', 'c 5-8']);
  });

  it('C++ 的巢狀預設值、operator()、巨集與 requires', () => {
    assert.deepStrictEqual(ranges('cpp', 'void foo(std::pair<int, int> p = {{1, 2}}) {', '}', 'class A {', '  int operator()(int x) {', '  }', '  MY_MACRO(x) {', '  }', '  A() {', '  }', '  ~A() {', '  }', '};', 'template <typename T>', 'void f(T x) requires requires(T a) { a + a; } {', '}'), ['foo 1-2', 'A 3-12', 'A.operator() 4-5', 'A.A 8-9', 'A.~A 10-11', 'f 14-15']);
  });

  it('Rust 巨集裡逗號分開的宣告、沒有內容的 trait 方法', () => {
    assert.deepStrictEqual(ranges('rust', 'my_macro!(', '    struct Foo {', '        x: i32,', '    },', '    struct Bar {', '        y: i32,', '    }', ');'), ['Foo 2-4', 'Bar 5-7']);
    assert.deepStrictEqual(ranges('rust', 'trait T {', '    fn foo() -> Bar<{ 1 + 2 }>;', '    fn bar() -> i32;', '    fn baz(&self) {', '    }', '}'), ['T 1-6', 'T.baz 4-5']);
  });

  it('Go 的匿名 struct 不是型別，沒有內容的函式不會吃掉下一個', () => {
    assert.deepStrictEqual(ranges('go', 'func foo() struct {', '\ta int', '} {', '\treturn struct{ a int }{a: 1}', '}', 'func ext(x int)', 'func bar() {', '}', 'type (', '\tA struct {', '\t\tinner struct {', '\t\t\tx int', '\t\t}', '\t}', '\tB interface {', '\t}', ')'), ['foo 1-5', 'ext 6-6', 'bar 7-8', 'A 10-14', 'B 15-16']);
  });

  it('Dart 的 record 回傳型別，以及直接回傳集合再接續呼叫', () => {
    assert.deepStrictEqual(ranges('dart', '(int, String) foo() {', '}', 'int bar() => {', '  1,', '}', '  .length;', 'int baz() {', '}'), ['foo 1-2', 'bar 3-6', 'baz 7-8']);
  });

  it('F# 的屬性和宣告寫在同一行', () => {
    assert.deepStrictEqual(ranges('fsharp', '[<Struct>] type A =', '    val x: int', 'and B =', '    val y: int', '[<EntryPoint>] let main argv =', '    0'), ['A 1-2', 'B 3-4', 'main 5-6']);
  });

  it('Scala 的結構型別用 with 連接', () => {
    assert.deepStrictEqual(ranges('scala', 'def foo(): { def a: Int } with { def b: Int } = {', '  null', '}', 'def bar(): Unit = {', '}'), ['foo 1-3', 'bar 4-5']);
  });

  it('Shell 的函式內容可以是小括號或流程控制', () => {
    assert.deepStrictEqual(ranges('shellscript', 'a() (', '  case x in y) echo ;; esac', ')', 'b() if true; then', '  echo if', 'fi', 'c()', '[[ -n $1 ]]', 'd() for x in 1; do', '  if x; then y; fi', 'done', 'function e while x; do', 'done', 'f() {', '}'), ['a 1-3', 'b 4-6', 'c 7-8', 'd 9-11', 'e 12-13', 'f 14-15']);
  });
});

describe('Go、PHP、Rust、Python 的其他寫法', () => {
  it('Go：寫在行首的匿名函式不是方法；第一行就是函式又有 BOM', () => {
    assert.deepStrictEqual(ranges('go', 'var f =', 'func(x int) error {', '  return nil', '}', 'func (s *S) b() {', '}'), ['S.b 5-6']);
    assert.deepStrictEqual(ranges('go', '\ufefffunc main() {', '}', 'func (s S) a() {', '}'), ['main 1-2', 'S.a 3-4']);
    assert.deepStrictEqual(ranges('go', '\ufefffunc (s S) a() {', '}'), ['S.a 1-2']);
  });

  it('PHP：大寫的開頭標籤和函式同一行', () => {
    assert.deepStrictEqual(ranges('php', '<?PHP function a() {}', 'function b() {}'), ['a 1-1', 'b 2-2']);
  });

  it('Rust：原始 C 字串', () => {
    assert.deepStrictEqual(ranges('rust', 'fn a() {', '  let s = cr#"b " { c"#;', '  let t = br"{";', '}', 'fn d() {}'), ['a 1-4', 'd 5-5']);
  });

  it('Python：f 字串插值裡的註解與巢狀的格式', () => {
    assert.deepStrictEqual(ranges('python', 'def a():', '    x = f"""{', '        1  # } """', '    }"""', 'def b():', '    pass'), ['a 1-4', 'b 5-6']);
    assert.deepStrictEqual(ranges('python', 'def a():', "    x = f'{y:#x} {z!r:{w}#>10} # }'", '    x = f"""{v:{d[\'}"""\']}}"""', 'def b():', '    pass'), ['a 1-3', 'b 4-5']);
  });
});
