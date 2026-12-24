import * as assert from 'assert';
import { mergeRules } from '../../src/detection/engine';
import { BUILTIN_RULES } from '../../src/detection/languages';
import { detect, lines as joined, names, outline, ranges } from './helpers';

function sameWithCrlf(languageId: string, lines: string[]): string[] {
  const found = ranges(languageId, ...lines);
  assert.deepStrictEqual(ranges(languageId, ...lines.map((line) => `${line.replace(/\n/g, '\r\n')}\r`)), found, 'CRLF');
  return found;
}

const dart = (...lines: string[]) => sameWithCrlf('dart', lines);
const scala = (...lines: string[]) => sameWithCrlf('scala', lines);

describe('Dart 的函式寫法', () => {
  it('名稱可以是 get、set、show、hide、on 這類只在特定位置有意義的字', () => {
    assert.deepStrictEqual(
      dart('class A {', '  T? get<T>() {', '  }', '  void set(String a, {bool b = false}) {', '  }', '  void show() => b = 1;', '  Future<void> hide({', '    bool c = true,', '  }) async {', '  }', '  int get get => 1;', '  set set(int v) {', '  }', '}', 'Future<B> on(Uri url) =>', '    c(url);', 'void external() {', '}', 'int await(int d) => yield(d);', 'int yield(int d) => d;', 'on$E is$F() {', '}'),
      ['A 1-14', 'A.get 2-3', 'A.set 4-5', 'A.show 6-6', 'A.hide 7-10', 'A.get 11-11', 'A.set 12-13', 'on 15-16', 'external 17-18', 'await 19-19', 'yield 20-20', 'is$F 21-22'],
    );
  });

  it('回傳型別是 Function、有大括號的泛型、跨行的 record，或名稱前有好幾行', () => {
    assert.deepStrictEqual(
      dart(
        'Function a<T>(T b) => c;',
        'Function Function([int]) d(int x) {',
        '}',
        'Map<String, void Function({int a})> e() {',
        '}',
        'Future<({List<int> f, String g})> h() async {',
        '}',
        '(',
        '  int i,',
        '  {String j}',
        ') k() {',
        '}',
        '@V(',
        '  W(x(1)),',
        ') void y() {',
        '}',
        'class L {',
        '  static',
        '      Future<int> m() {',
        '  }',
        '  int Function(int)',
        '      get n => o;',
        '}',
      ),
      ['a 1-1', 'd 2-3', 'e 4-5', 'h 6-7', 'k 8-12', 'y 13-16', 'L 17-23', 'L.m 18-20', 'L.n 21-22'],
    );
  });

  it('參數與變數裡的 Function 型別、舊式的函式參數不是函式', () => {
    assert.deepStrictEqual(
      dart('void a(', '  void Function(int)? b,', '  int c(int d, int e),', '  bool Function() f) {', '  int Function(int g) h = (int i) => i;', '}', 'R j<R>(Zone? k,', '    R l(int m)) {', '}', 'class N {', '  void Function() o = () {', '  };', '  int Function(int p) get q => r;', '}'),
      ['a 1-6', 'j 7-9', 'N 10-14', 'N.q 13-13'],
    );
  });

  it('沒寫回傳型別的函式與方法；呼叫、控制敘述與 switch 的分支不算', () => {
    assert.deepStrictEqual(
      dart('main() {', '  helper(x) => x;', '  foo(1);', '  if (a) {', '  }', '  for (final b in c) {', '  }', '  try {', '  }', '  catch (e) {', '  }', '  test("a", () {', '  });', '  return switch (d) {', '    E(f: 1) => 2,', '    _ => 3,', '  };', '}', 'class G {', '  G(this.x) {', '  }', '  build<T>(context) async {', '  }', '  static get(y) => y;', '  @override', '  operator ==(z) => true;', '  set w(v) {}', '  external k();', '}', 'on(event)', '{', '}'),
      ['main 1-18', 'main.helper 2-2', 'G 19-29', 'G.G 20-21', 'G.build 22-23', 'G.get 24-24', 'G.operator == 26-26', 'G.w 27-27', 'on 30-32'],
    );
  });

  it('寫在下一行的建構子呼叫不是建構子', () => {
    assert.deepStrictEqual(
      dart('class A {', '  static const A b =', '      A._(0, true ? "" : "c");', '  static const A d =', '      const A(', '    1,', '  );', '  e() {', '    A(2);', '    A.f(3);', '  }', '  static A g() =>', '      A(4);', '  static final h = i', '      ? A(5)', '      :', '      A(6);', '  const A._(this.x, this.y);', '  @override', '  A(this.x);', '}'),
      ['A 1-21', 'A.e 8-11', 'A.g 12-13', 'A.A._ 18-18', 'A.A 20-20'],
    );
  });

  it('switch 的模式不是函式；case 裡宣告的函式照樣抓到', () => {
    assert.deepStrictEqual(
      dart('int a(b) {', '  return switch (b) {', '    c when (b > 1) => 2,', '    D e when(b) => 3,', '  };', '}', 'void f(int g) {', '  switch (g) {', '    case 1:', '      int h() {', '      }', '  }', '}'),
      ['a 1-6', 'f 7-13', 'f.h 10-11'],
    );
  });

  it('建構子的初始化清單有大括號、條件式或 switch；分號可以在後面幾行', () => {
    assert.deepStrictEqual(
      dart(
        'class A {',
        '  A.b(c) : d = c is int ? {} : [] {',
        '    e();',
        '  }',
        '  A.f(c) : d = c as bool ? {"g": "h"} : {"i"} {',
        '    e();',
        '  }',
        '  A.j(c) : d = switch (c) { 1 => 2, _ => 3 }, k = c ?? {} {',
        '    e();',
        '  }',
        '  A.l(c) : d = c! {',
        '    e();',
        '  }',
        '  A.m()',
        '      : d = {}',
        '  ;',
        '  A.n([Map<int, List<int Function(int)>> o = const {}]) : d = <int>{} {',
        '  }',
        '  A.p() : d = q++',
        '  {',
        '  }',
        '  A.r(c) : d = c == null ? const <int, List<int>>{}',
        '      : e(c);',
        '  A.new(c) : d = c as List<int>? {',
        '  }',
        '  A.s(c) : d = c as List<int> {',
        '  }',
        '}',
      ),
      ['A 1-28', 'A.A.b 2-4', 'A.A.f 5-7', 'A.A.j 8-10', 'A.A.l 11-13', 'A.A.m 14-16', 'A.A.n 17-18', 'A.A.p 19-21', 'A.A.r 22-23', 'A.A.new 24-25', 'A.A.s 26-27'],
    );
  });

  it('extension type 的 const 不是名稱；檔案開頭的 #! 不影響後面', () => {
    assert.deepStrictEqual(dart("#!/usr/bin/env dart 'a {", 'extension type const A(int b) {', '  int c() => 1;', '}', 'extension type D._(int e) {', '  D(int f) : this._(f);', '}', 'extension type on G {', '}', 'extension type on(int h) {}', 'extension on (int, int) {', '}', 'class on {}'), ['A 2-4', 'A.c 3-3', 'D 5-7', 'D.D 6-6', 'type 8-9', 'on 10-10', 'on 13-13']);
  });

  it('字串與插值：原始字串、插值裡的字串與註解、沒有結尾的字串', () => {
    const body = (inside: string) => dart('void a() {', `  final b = ${inside};`, '}', 'void c() {', '}');
    for (const inside of ["'${r'\\'}{'", "'${d /* ' } */}{'", '"${{1: "}"}["{"]}{"', "r'\\' '{'", "'\\${{'", "'$d{'", '"""\n{ " ${e("""}""")} {\n"""', "'''${\n f(() { return '}'; }) // }\n} {'''", "'${", "'${'", '"{']) {
      const breaks = inside.split('\n').length - 1;
      assert.deepStrictEqual(body(inside), [`a 1-${3 + breaks}`, `c ${4 + breaks}-${5 + breaks}`], inside);
    }
  });

  it('只有宣告沒有內容的不算函式；async 可以在下一行', () => {
    assert.deepStrictEqual(names('dart', 'abstract class A {', '  int b();', '  external int c();', '  int get d;', '  set e(int f);', '  Stream<int> g()', '      async* {', '  }', '  int get h', '      => 1;', '}'), ['A', 'A.g', 'A.h']);
  });
});

describe('Scala 的名稱與標頭', () => {
  it('符號名稱、結尾是底線加符號、反引號與錢字號', () => {
    assert.deepStrictEqual(
      scala('trait A {', '  def +(b: Int) = 1', '  def unary_- : Int = 2', '  def c_=(d: Int): Unit = { e = d }', '  def f_? = true', '  def `g h` = 3', '  def i$j(k: Int): Int', '  def ∘[L](m: L) = 4', '  def 🌀=(n: Int) = 5', '  def this(o: Int) = this()', '}', 'class ::[P](q: P)', 'object `r s` {', '}', 'trait T$U extends V', 'object <:<'),
      ['A 1-11', 'A.+ 2-2', 'A.unary_- 3-3', 'A.c_= 4-4', 'A.f_? 5-5', 'A.`g h` 6-6', 'A.i$j 7-7', 'A.∘ 8-8', 'A.🌀= 9-9', 'A.this 10-10', ':: 12-12', '`r s` 13-14', 'T$U 15-15', '<:< 16-16'],
    );
  });

  it('註記有括號、型別參數或反引號，修飾字後面沒有空白或換行', () => {
    assert.deepStrictEqual(
      scala(
        '@a(Array(b(1))) class C',
        '@`inline` final def d = 1',
        '@e(1)(f = "(") private[this] def g = 2',
        '@h[I] @j.k(',
        '  "l"',
        ') def m = 3',
        'override protected[this]def n(o: Int) = 4',
        'private [p] object Q',
        'private',
        '  def r = 5',
        '@(s @t(1))(2) def u = 6',
        '@v@w(1)class X',
        'erased def y = 7',
        'object',
        '  Z',
      ),
      ['C 1-1', 'd 2-2', 'g 3-3', 'm 4-6', 'n 7-7', 'Q 8-8', 'r 9-10', 'u 11-11', 'X 12-12', 'y 13-13', 'Z 14-15'],
    );
  });

  it('package object 算物件；enum 當一般名稱用時不是型別', () => {
    assert.deepStrictEqual(scala('package object a {', '  def b = 1', '}', 'enum C[D] {', '  case E', '}', 'enum F:', '  case G', 'def h = {', '  enum foreach println', '  enum match {', '    case _ => 1', '  }', '}'), ['a 1-3', 'a.b 2-2', 'C 4-6', 'F 7-8', 'h 9-14']);
  });

  it('打到一半的 def 不會把下一行的字當成名稱', () => {
    assert.deepStrictEqual(names('scala', 'def', 'val a = 1', 'def = 2', 'def :', 'object', 'def b = 3'), ['b']);
  });
});

describe('Scala 的結尾', () => {
  it('同一行開始的內容，到這個敘述結束為止，不看後面的縮排', () => {
    assert.deepStrictEqual(
      scala('object A {', '  def b = c.d', '    @e lazy val f = 1', '    def g = h', '', '  def i: J = ???', '      k()', '  def l = (m, n)', '    { o }', '  def p = q _', '    r { }', '}'),
      ['A 1-12', 'A.b 2-2', 'A.g 4-4', 'A.i 6-6', 'A.l 8-9', 'A.p 10-10'],
    );
  });

  it('運算子、方法鏈與大括號可以接在下一行', () => {
    assert.deepStrictEqual(
      scala('def a = b', '  .c', '  .d {', '  }', '  + e', 'def f = g ||', 'h', 'def i = j k', 'l', 'def m = n', '{', '}', 'def o = {', '}.p', 'def q = new R', '  with S {', '}', 'def t =', '"""', 'u', '""".v', 'def w = x y', '', 'z'),
      ['a 1-5', 'f 6-7', 'i 8-9', 'm 10-12', 'o 13-14', 'q 15-17', 't 18-21', 'w 22-22'],
    );
  });

  it('if、for、try、match 分成好幾行', () => {
    assert.deepStrictEqual(
      scala(
        'def a = if (b)',
        '  c',
        'else if (d) e',
        'else {',
        '}',
        'def f = for (g <- h)',
        '  yield i',
        'def j = for {',
        '  k <- l',
        '} yield {',
        '  m',
        '}',
        'def n = try o',
        'catch {',
        '  case p => q',
        '}',
        'finally r',
        'def s(t: Int) = t match',
        'case 1 =>',
        '  u',
        'case 2 => v',
        'def w = x.match',
        '  case y => z',
        'if (aa) {',
        '  def bb = cc',
        '}',
        'else dd',
      ),
      ['a 1-5', 'f 6-7', 'j 8-12', 'n 13-17', 's 18-21', 'w 22-23', 'bb 25-25'],
    );
  });

  it('縮排區塊的結尾與 end 標記', () => {
    assert.deepStrictEqual(
      scala(
        'object A:',
        '',
        '  def b =',
        '    c',
        '    // d',
        '  end b',
        '',
        '  def e = if f then',
        '    g',
        '  end if',
        '  end e',
        '  def h = 1',
        '  end = 2',
        '    end A',
        'class I(j: Int)',
        ':',
        '  def k: Int',
        '    = 3',
        'def l = m:',
        '  n =>',
        '    o',
        'def p =',
        '    q',
        '  def r = 4',
        'object `s t` {',
        '}',
        ';',
        'end `s t`',
        'def =?=(u: V)',
        '  : W = x',
        'def ==(y: Z): AA =',
        '  bb',
        'end ==',
      ),
      ['A 1-14', 'A.b 3-6', 'A.e 8-11', 'A.h 12-12', 'I 15-18', 'I.k 17-18', 'l 19-21', 'p 22-23', 'r 24-24', '`s t` 25-28', '=?= 29-30', '== 31-33'],
    );
  });

  it('標頭分成好幾行、沒有等號的寫法、回傳型別裡的大括號', () => {
    assert.deepStrictEqual(
      scala(
        'def a[B]',
        '    (c: B)',
        '    : D',
        '    = 1',
        'def e(f: Int)',
        '{',
        '}',
        'def g: { val h: Int } with {',
        '  def i: Int',
        '} = {',
        '}',
        'def j: K',
        '  with L',
        'def m: Int',
        '(n + 1)',
        'class O',
        '    (p: Int)',
        '  extends Q',
        '  // r',
        '{',
        '}',
        'class S',
        '',
        '{',
        '}',
        'object T extends {',
        '  val u = 1',
        '}',
        '  with V {',
        '}',
        'object W',
        '(1, 2)',
        'class X extends \\/ with /\\',
        '',
        'class Y extends Z,',
        '  AA',
      ),
      ['a 1-4', 'e 5-7', 'g 8-11', 'g.i 9-9', 'j 12-13', 'm 14-14', 'O 16-21', 'S 22-22', 'T 26-30', 'W 31-31', 'X 33-33', 'Y 35-36'],
    );
  });
});

describe('Scala 的字串、引用與 XML', () => {
  const body = (...inside: string[]) => [scala('def a = {', ...inside, '}', 'def b = {', '}'), [`a 1-${inside.length + 2}`, `b ${inside.length + 3}-${inside.length + 4}`]];

  it('符號、引用與字元裡的單引號不會吃掉整行', () => {
    for (const line of ["f('c, { 1 })", "'{ d('e) }", "${ f('g) }", "h('{', '\\'', '\"', '\\u0022','{')", "'[t] match { case '[u] => 1 }"]) {
      const [got, want] = body(line);
      assert.deepStrictEqual(got, want, line);
    }
    assert.deepStrictEqual(scala("inline def a(b: Int) = ${ c('b) }", "def c(b: Expr[Int]) = '{", '  $b }', 'def d = 1'), ['a 1-1', 'c 2-3', 'd 4-4']);
  });

  it('插值裡的錢字號跳脫與註解', () => {
    for (const line of ['s"$${"', 's"$"{$""', 's"""$"{"""', 's"${c /* } " */}{"', 'raw"\\"{"', '"$${" + \'}\'  + "{}{"']) {
      const [got, want] = body(line);
      assert.deepStrictEqual(got, want, line);
    }
  });

  it('XML 裡的文字不是程式，大括號裡的才是', () => {
    for (const lines of [
      ['<c>don\'t { "}" } "</c>'],
      ['<c d="{" e={f("}")}>/* // {{ </c>', '1'],
      ['val g = <h>', 'def notCode = {{', '<i/><!-- } --></h>', '<j>{k.map { l => <m>}}</m> }}</j>'],
      ['val n = <![CDATA[ } ]]>'],
      ['if (o <p) q else { r }'],
    ]) {
      const [got, want] = body(...lines);
      assert.deepStrictEqual(got, want, lines.join('\n'));
    }
    assert.deepStrictEqual(scala('def a = <b c={d}>', '{', '  def e = 1', '}', '</b>', '  <f/>', 'def g = <h>', '<i></h>', 'def j = 1'), ['a 1-6', 'a.e 3-3', 'g 7-8', 'j 9-9']);
  });

  it('指令檔開頭的 #! 區塊', () => {
    assert.deepStrictEqual(scala('#!/bin/sh', 'exec scala a/*.jar {', '!#', 'def b = 1'), ['b 4-4']);
    assert.deepStrictEqual(scala('#!/usr/bin/env -S scala-cli a/*.sc', 'def b = 1'), ['b 2-2']);
  });
});

describe('Scala 的自訂規則', () => {
  const found = (rule: object, ...lines: string[]) =>
    detect(joined(...lines), 'scala', mergeRules(BUILTIN_RULES, [{ languages: ['scala'], kind: 'function', body: 'braceOrIndent', ...rule } as never], ['scala-method'])).symbols.map((s) => `${s.name} ${s.startLine + 1}-${s.endLine + 1}`);

  it('不是 def 或型別的規則照縮排找結尾', () => {
    assert.deepStrictEqual(found({ id: 'given', pattern: '^\\s*given\\s+(?<name>\\w+)' }, 'given a: B[C] with', '  def d = 1', 'given e: F = g'), ['a 1-2', 'e 3-3']);
    assert.deepStrictEqual(found({ id: 'extension', pattern: '^(?<name>extension)' }, 'extension (a: B)', '  def c = 1', '', '  def d = 2', 'def e = 3'), ['extension 1-4', 'e 5-5']);
  });

  it('覆寫 def 的規則，比對到括號或等號為止', () => {
    for (const pattern of ['^def (?<name>\\w+)\\(', '^def (?<name>\\w+)[^=]*=']) {
      assert.deepStrictEqual(found({ id: 'scala-def', pattern }, 'def a(b: Int) = c', '  .d(e)', '    val f = 1', 'def g() =', '  h', 'end g'), ['a 1-2', 'g 4-6'], pattern);
    }
  });
});

describe('Scala 的小於與 XML', () => {
  it('比較的右邊沒有空白，後面剛好有 /> 或結尾標籤', () => {
    for (const later of ['val s = "a/>b"', 'val s = <br/>', 'val s = <b>x</b>', '// </b>']) {
      assert.deepStrictEqual(ranges('scala', 'def foo(a: Int, b: Int) = {', '  val ok = a <b && b > 0', `  ${later}`, '}', 'def bar() = {', '  1', '}'), ['foo 1-4', 'bar 5-7'], later);
    }
  });

  it('標籤的屬性有各種寫法；XML 緊接在逗號後面', () => {
    assert.deepStrictEqual(
      ranges('scala', 'def foo() = {', '  val x = <a b="1" c:d=\'2\'', '    e={f("}")} g = "h">', '    def fake() = 1', '  </a>', '  val y = List(<a>', '    def fake1() = 1', '  </a>,<b>', '    def fake2() = 2', '  </b>,<i j={k}/>)', '}', 'def bar() = { 1 }'),
      ['foo 1-11', 'bar 12-12'],
    );
  });
});

describe('Dart 的運算式與頂層存取子', () => {
  it('switch 運算式的 || 與 &&、運算子後面換行的建構子呼叫，不是宣告', () => {
    assert.deepStrictEqual(ranges('dart', 'int f(Object x) => switch (x) {', '  Foo(a: 1) ||', '  Bar(b: 2) => 1,', '  Baz(c: 3) &&', '  Qux(d: 4) => 2,', '  _ => 0,', '};'), ['f 1-7']);
    for (const operator of ['+', '-', '*', '/', '%', '~/', '^', '<', '>', '!', '<<']) {
      assert.deepStrictEqual(ranges('dart', 'class Vec {', '  const Vec(this.x);', `  static final a = Vec(1) ${operator}`, '      Vec(2);', '  @A<B>()', '  Vec.c();', '}'), ['Vec 1-7', 'Vec.Vec 2-2', 'Vec.Vec.c 6-6'], operator);
    }
  });

  it('頂層的 get、set 是函式，類別裡的是方法', () => {
    assert.deepStrictEqual(outline(detect(['int get a => 1;', 'set a(int v) {}', 'class B {', '  int get c => 1;', '  set c(int v) {}', '}'].join('\n'), 'dart').symbols), { 'function a@0-0': {}, 'function a@1-1': {}, 'class B@2-5': { 'method c@3-3': {}, 'method c@4-4': {} } });
  });

  it('Dart：上面有還沒打完的類別時，建構子照樣列出', () => {
    assert.deepStrictEqual(ranges('dart', 'class A', '', 'class B extends C {', '  const B(this.d);', '  B.e() {', '  }', '}'), ['A 1-1', 'B 3-7', 'B.B 4-4', 'B.B.e 5-6']);
  });
});
