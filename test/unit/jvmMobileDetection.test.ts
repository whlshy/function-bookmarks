import * as assert from 'assert';
import { ranges } from './helpers';

describe('Kotlin、Swift、Dart、Groovy 等語言的名稱與標頭', () => {
  it('Kotlin 的反引號名稱、跨行的型別參數與接收者', () => {
    assert.deepStrictEqual(
      ranges('kotlin', 'class A {', "  fun `it doesn't work {`() {", '  }', '  @B(c = D(1)) fun <', '    T : E<F>', '  > g(x: T) {', '  }', '}', 'class', '  H(', '  val x: Int', ') : I() {', '}', 'fun (() -> Unit).j() {', '}', 'fun <T> Map<String, List<T>>?.k() {', '}', 'fun A.`l m`() = 1', 'fun `n` () {', '}'),
      ["A 1-8", "A.`it doesn't work {` 2-3", 'A.g 4-7', 'H 9-13', 'j 14-15', 'k 16-17', '`l m` 18-18', '`n` 19-20'],
    );
  });

  it('Swift 的運算子、反引號名稱與修飾字', () => {
    assert.deepStrictEqual(
      ranges('swift', 'struct A {', '  static func == (a: A, b: A) -> Bool {', '  }', '  static prefix func -(a: A) -> A {', '  }', '  func `default`() {', '  }', '  @B(c: d(1)) dynamic func e() async throws -> F {', '  }', '  package init?<T>(x: T) {', '  }', '}', 'func +++<T>(a: T, b: T) -> T {', '}'),
      ['A 1-12', 'A.== 2-3', 'A.- 4-5', 'A.`default` 6-7', 'A.e 8-9', 'A.init 10-11', '+++ 13-14'],
    );
  });

  it('Dart 的回傳型別在上一行、函式型別、operator 與巢狀參數', () => {
    assert.deepStrictEqual(
      ranges('dart', 'class A {', '  static Future<List<int>>', '      b(int x) async {', '  }', '  bool operator ==(Object o) {', '  }', '  int operator [](int i) => 1;', '  void Function(int) c() {', '  }', '  D? Function<T>(E<T> e)? f(', '      {required void Function({int x}) g}) sync* {', '  }', '  external int h();', '  int i;', '}', 'E<F<G<H<I>>>> j() {', '}', 'void k() {', '  if (l) {', '  }', '  return m(n) {', '  };', '}'),
      ['A 1-15', 'A.b 2-4', 'A.operator == 5-6', 'A.operator [] 7-7', 'A.c 8-9', 'A.f 10-12', 'j 16-17', 'k 18-23'],
    );
  });

  it('Groovy 的引號名稱、錢字號、巢狀泛型與上一行的型別', () => {
    assert.deepStrictEqual(
      ranges('groovy', 'class A {', '  def "should do #x { }"() {', '  }', "  void 'it''s'() {", '  }', '  @B(c = @D("x")) void e$1() {', '  }', '  static <T extends F<T>> T g(T x) {', '  }', '  public Map<String, List<String>>', '      h() {', '  }', '}'),
      ['A 1-13', 'A.should do #x { } 2-3', 'A.e$1 6-7', 'A.g 8-9', 'A.h 10-12'],
    );
  });

  it('Elixir 的運算子、Zig 的引號名稱、HLSL 的回傳型別在上一行', () => {
    assert.deepStrictEqual(ranges('elixir', 'defmodule A do', '  def a + b do', '  end', '  defmacro left <~> right do', '  end', '  def %B{} = b |> c, do: b', '  def d(x) when x > 1, do: x', '  def e, do: 1 + 2', 'end'), ['A 1-9', 'A.+ 2-3', 'A.<~> 4-5', 'A.d 7-7', 'A.e 8-8']);
    assert.deepStrictEqual(ranges('zig', 'pub fn @"a b"() void {', '}', 'const @"c d" = struct {', '    fn e() void {}', '};'), ['@"a b" 1-2', '@"c d" 3-5', '@"c d".e 4-4']);
    assert.deepStrictEqual(ranges('hlsl', 'float4', 'main(float2 x : TEXCOORD0) : SV_Target', '{', '  return', '  a(x);', '}', 'static const float4', '    b() {', '}'), ['main 1-6', 'b 7-9']);
  });
});
