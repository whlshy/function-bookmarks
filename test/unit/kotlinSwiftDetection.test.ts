import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { detect, lines, names, outline, ranges } from './helpers';

const kotlin = (...lines: string[]) => ranges('kotlin', ...lines);
const swift = (...lines: string[]) => ranges('swift', ...lines);

describe('Kotlin 的型別與函式名稱', () => {
  it('expect、actual、external 型別，以及夾在修飾字之間的註記', () => {
    assert.deepStrictEqual(
      names('kotlin', 'internal expect class A(x: Int) {', '  fun b()', '}', 'public actual abstract class C actual constructor() : D()', 'external interface E', 'actual object F', 'internal expect annotation class G()', 'public @H(1) data class I(val x: Int)', 'internal @J inline fun k() {}', 'data object L'),
      ['A', 'A.b', 'C', 'E', 'F', 'G', 'I', 'k', 'L'],
    );
  });

  it('fun 後面直接接型別參數，或名稱寫在下一行', () => {
    assert.deepStrictEqual(kotlin('private fun<T> a(x: T) {', '}', 'fun', '  b(x: Int) {', '}', 'fun <T>', '  C<T>', '  .d() {', '}', 'class', '  E', 'object', '  F {', '}'), ['a 1-2', 'b 3-5', 'd 6-9', 'E 10-11', 'F 12-14']);
  });

  it('註記的括號結束後直接接函式，或註記有使用位置、方括號、型別參數', () => {
    assert.deepStrictEqual(
      kotlin('@Deprecated(', '  message = "x",', '  replaceWith = ReplaceWith("a(b(c(d())))", e(f(g())))', ')public fun i(): Int = 1', '@receiver:J<K>fun K.l() {', '}', '@[M N(1)] fun o() {', '}', '@P<Q<R>>(1)@S fun t() {', '}', '@`a b`.`c`(1) fun `d` () {', '}', 'context(U, V<W>) fun x() {', '}', 'context(_: Y) private class Z'),
      ['i 1-4', 'l 5-6', 'o 7-8', 't 9-10', '`d` 11-12', 'x 13-14', 'Z 15-15'],
    );
  });

  it('接收者是巢狀型別、函式型別、有註記或反引號名稱', () => {
    assert.deepStrictEqual(
      names('kotlin', 'fun A<B>.C.d() {}', 'fun Map<String, (Int) -> List<E>>.f() {}', 'fun G<H>.I<J>?.k() {}', 'fun `L m`.n() {}', 'fun (suspend (O) -> P)?.q() {}', 'fun ((R) -> (S) -> T).u() {}', 'fun @V W.x() {}', 'fun (Y & Any).z() {}', 'val A.b: Int get() = 1', `fun ${'A<'.repeat(15)}B${'>'.repeat(15)}.c() {}`, `@D${'('.repeat(15)}1${')'.repeat(15)} fun e() {}`),
      ['d', 'f', 'k', 'n', 'q', 'u', 'x', 'z', 'c', 'e'],
    );
  });

  it('fun interface 只算一個型別，匿名函式與沒有名稱的 object 不算', () => {
    assert.deepStrictEqual(
      kotlin('fun interface A {', '  fun b()', '}', 'val c =', '  fun String.(x: Int): Int {', '    return x', '  }', 'val d = e(', '  fun(x: Int): Int { return x },', '  fun (x: Int) = x,', '  suspend fun() {},', '  fun List<C>.(x: D) {},', '  fun E.F<G>?.() = 1,', '  object : F {', '    override fun g() {}', '  },', ')', 'class H {', '  companion object', '  init {', '  }', '  companion object {', '    fun i() {}', '  }', '}'),
      ['A 1-3', 'A.b 2-2', 'g 15-15', 'H 18-25', 'H.i 23-23'],
    );
  });
});

describe('正在打的宣告還沒有名稱', () => {
  it('Kotlin：下一行的宣告照樣找得到', () => {
    assert.deepStrictEqual(
      kotlin('fun', 'fun a() {', '}', 'fun', '', 'private inline fun b() {', '}', 'fun C.', 'fun d() {', '}', 'fun <T>', 'suspend fun e() {', '}', 'class', 'fun f() {', '}', 'interface', 'data class G(val x: Int)', 'fun h', 'fun i() {', '}', 'fun C.D<E>.', 'val j = 1'),
      ['a 2-3', 'b 6-7', 'd 9-10', 'e 12-13', 'f 15-16', 'G 18-18', 'h 19-19', 'i 20-21'],
    );
  });

  it('Swift：下一行的宣告照樣找得到', () => {
    assert.deepStrictEqual(
      swift('func', 'func a() {', '}', 'func', '', 'private static func b() {', '}', 'struct', 'func c() {', '}', 'extension', 'final class D {', '}', 'extension E.', 'func f() {', '}', 'func g', 'func h() {', '}', 'func', '  i<J>(k: J) {', '}'),
      ['a 2-3', 'b 6-7', 'c 9-10', 'D 12-13', 'E 14-14', 'f 15-16', 'g 17-17', 'h 18-19', 'i 20-22'],
    );
  });
});

describe('Kotlin 型別的範圍', () => {
  it('父類別、where、主建構子寫在下一行', () => {
    assert.deepStrictEqual(
      kotlin('class A :', '    B(1), C {', '  fun d() {}', '}', 'class E(x: Int) :', '    F(x)', '', 'class G', 'class H<', '    in I : J<K>,', '    out L', '    > : M<I>', '{', '}', 'class N', '    : O,', '    P by q', 'class R<S>(x: S)', '    where S : T,', '          S : U {', '}', '@DD(object : EE {}) class FF', '  constructor(x: Int) {', '}', 'class V :', '  @Suppress("x")', '  @W<X>("y") @`v w`(1)', '  Z() {', '}', 'fun aa(): @BB', '  CC = 1'),
      ['A 1-4', 'A.d 3-3', 'E 5-6', 'G 8-8', 'H 9-14', 'N 15-17', 'R 18-21', 'FF 22-24', 'V 25-29', 'aa 30-31'],
    );
  });

  it('次要建構子列在類別裡；寫在下一行的主建構子不算', () => {
    assert.deepStrictEqual(
      kotlin('class A(x: Int) {', '  constructor() : this(1)', '  @Inject internal constructor(', '    y: String,', '  ) : this(', '    2,', '  ) {', '    b()', '  }', '  fun b() {}', '}', 'class C {', '  class D<E>', '  constructor(x: E) {', '    constructor() : this(f)', '  }', '  class G', '  @H("}") // 說明', '  private constructor(x: Int)', '  object I', '  constructor(x: Int) : super(x) {', '  }', '}', 'constructor(1)'),
      ['A 1-11', 'A.constructor 2-2', 'A.constructor 3-9', 'A.b 10-10', 'C 12-23', 'C.D 13-16', 'C.D.constructor 15-15', 'C.G 17-19', 'C.I 20-20', 'C.constructor 21-22'],
    );
  });

  it('主建構子有註記或修飾字；object 後面的 constructor 是外層類別的', () => {
    assert.deepStrictEqual(
      kotlin('class A', '@Inject internal constructor(', '  val b: C', ') : D() {', '}', 'class E private', 'constructor()', 'class F {', '  object G', '  constructor(x: Int) {', '  }', '}', 'class H @I(J::class) constructor(x: Int)', '  : K'),
      ['A 1-5', 'E 6-7', 'F 8-12', 'F.G 9-9', 'F.constructor 10-11', 'H 13-14'],
    );
  });

  it('委派給運算式：物件、呼叫與跨行的運算式', () => {
    assert.deepStrictEqual(
      kotlin('class A : B by object : B {', '  override fun c() {}', '} {', '  fun d() {}', '}', 'class E(f: F) : F by f {', '}', 'class G : H by i(', '  { 1 }', ')', '  ?: j, K {', '}', 'class L : M by (n { 1 }), O<P>', 'where Q : R', 'class S : T by u where V : W {', '}'),
      ['A 1-5', 'A.c 2-2', 'A.d 4-4', 'E 6-7', 'G 8-12', 'L 13-14', 'S 15-16'],
    );
  });

  it('沒有內容的型別不會吃到後面的程式', () => {
    assert.deepStrictEqual(kotlin('class A', '', 'interface B : C', '// x', 'object D', '@E', 'fun f() {', '}', 'enum class G', 'annotation class H', '{ 1 }.let { }'), ['A 1-1', 'B 3-3', 'D 5-5', 'f 7-8', 'G 9-9', 'H 10-11']);
  });
});

describe('Kotlin 用等號寫的函式範圍', () => {
  it('if else、try catch finally、when 跨行', () => {
    assert.deepStrictEqual(
      kotlin('fun a(b: Int) =', '  if (b > 1) c', '  else if (d)', '    e', '  else', '    f', 'fun g() =', '  try { h() }', '  catch (e: I) {', '    1', '  } catch (e: J) { 2 }', '  finally {', '  }', 'fun k() = when (l)', '{', '  1 -> 2', '  else -> 3', '}', 'fun m() = if (n) return else', '  throw o'),
      ['a 1-6', 'g 7-13', 'k 14-18', 'm 19-20'],
    );
  });

  it('等號、運算子、中綴函式與註記後面換行', () => {
    assert.deepStrictEqual(
      kotlin('fun a() =', '', '  @Suppress("x")', '  b', 'fun c() = (d shl 1) or', '  (e shl 2)', 'fun f() = g to', '  h', 'fun i() = j to k', 'fun l() = m as', '  N', 'fun o() = p in', '  q', 'fun r() = s +', '  t', 'fun u() = v', '  as W', 'fun x() = y', '  ?: z', 'fun aa() = bb', '  // cc', '', '  .dd()', 'fun ee(): FF', '  = 1', 'fun gg() =', '  value', '', 'private', 'fun hh() = open', 'data class ii'),
      ['a 1-4', 'c 5-6', 'f 7-8', 'i 9-9', 'l 10-11', 'o 12-13', 'r 14-15', 'u 16-17', 'x 18-19', 'aa 20-23', 'ee 24-25', 'gg 26-27', 'hh 30-30', 'ii 31-31'],
    );
  });

  it('運算式到行尾就結束，下一行是另一個宣告', () => {
    assert.deepStrictEqual(
      kotlin('fun a() = b as List<C>', 'fun d() = e as (F) -> G', 'fun h() = i is J?', 'fun k() = l<M>()', 'fun n() = o++', 'fun p() = q!!', 'fun r() = s::class', 'fun t() = ::u', 'fun v() = w@ { x }', 'fun y() = z.b { }', 'fun c() = d@{ return@d e }', 'fun f() = this@G', 'fun h() = super<I>.j()', 'fun k() = return', 'fun l() = l < m', 'fun n() = object : O<P>(), Q {', '}', 'fun r() = fun(x: Int): Int = x', 'fun s() = "${t { "u" }}"', "fun v() = 'w'", 'fun x() = `y z`', 'fun a() = 1.0e-3', 'fun b() = c; fun d() = 1', '{ 1 }'),
      ['a 1-1', 'd 2-2', 'h 3-3', 'k 4-4', 'n 5-5', 'p 6-6', 'r 7-7', 't 8-8', 'v 9-9', 'y 10-10', 'c 11-11', 'f 12-12', 'h 13-13', 'k 14-14', 'l 15-15', 'n 16-17', 'r 18-18', 's 19-19', 'v 20-20', 'x 21-21', 'a 22-22', 'b 23-23'],
    );
  });

  it('還沒打完的運算式不會吃到下一個宣告', () => {
    assert.deepStrictEqual(kotlin('fun a() =', '', 'private fun b() {', '}', 'fun c() = d +', 'val e = 1', 'class F {', '  fun g() =', '}', 'fun h(): Int ='), ['a 1-1', 'b 3-4', 'c 5-5', 'F 7-9', 'F.g 8-8', 'h 10-10']);
  });

  it('沒有內容的函式：回傳型別可以跨行', () => {
    assert.deepStrictEqual(kotlin('interface A {', '  fun b(', '    x: Int,', '  ): C<', '    D', '  >', '  fun e():', '    F', '  fun g()', '    where H : I', '  fun j(): (K) ->', '    L', '  val m: N', '}'), ['A 1-14', 'A.b 2-6', 'A.e 7-8', 'A.g 9-10', 'A.j 11-12']);
  });
});

describe('Kotlin 的字串', () => {
  it('多個錢字號的字串只有同樣數量的錢字號才是程式', () => {
    assert.deepStrictEqual(kotlin('fun a() {', '  b($$"""${"}""")', '  c($$"${ \'")', '  d($$"""$${e("}")}""")', '}', 'fun f() = $$"""', '  ${', '"""', 'fun g() {', '}'), ['a 1-5', 'f 6-8', 'g 9-10']);
  });

  it('插值裡的註解、字元與巢狀字串', () => {
    assert.deepStrictEqual(kotlin('fun a() {', '  b("${c /* } " */ }")', "  d(\"${e('}', '\"')}\")", '  f("""${g("${h("}")}")}""")', '  i("\\${")', "  j('\\'', '\"', '{')", '}', 'fun k() {', '}'), ['a 1-7', 'k 8-9']);
  });

  it('沒有結尾的字串只影響那一行', () => {
    assert.deepStrictEqual(kotlin('fun a() = "b {', 'fun c() {', '}', 'fun d() = "${e(', 'fun f() {', '}'), ['a 1-1', 'c 2-3', 'd 4-4', 'f 5-6']);
  });
});

describe('Swift 的型別與函式名稱', () => {
  it('擴充陣列、字典、可省略的型別，以及中間有型別參數的巢狀型別', () => {
    assert.deepStrictEqual(
      swift('extension [A] {', '  func b() {}', '}', 'extension [C: [D]] where C: E {', '}', 'extension F<G.H>.I {', '}', 'extension Int? {', '}', 'extension J<K> {', '}', 'extension L.`M`.N {', '}'),
      ['[A] 1-3', '[A].b 2-2', '[C: [D]] 4-5', 'F<G.H>.I 6-7', 'Int? 8-9', 'J 10-11', 'L.`M`.N 12-13'],
    );
  });

  it('class 後面接其他修飾字的是方法，不是型別', () => {
    assert.deepStrictEqual(swift('final class A: B {', '  class override func c() {', '  }', '  class final public func d() {', '  }', '  class var e: Int { 1 }', '  class private(set) var f: Int = 1', '  class subscript(x: Int) -> Int { 1 }', '  override class func g() {', '  }', '}', 'class open {', '}'), ['A 1-11', 'A.c 2-3', 'A.d 4-5', 'A.e 6-6', 'A.g 9-10', 'open 12-13']);
  });

  it('數學符號的運算子、緊接著型別參數的運算子', () => {
    assert.deepStrictEqual(
      names('swift', 'infix operator ≤', 'func ≤ (a: A, b: A) -> Bool {}', 'prefix func √(a: A) -> A {}', 'func •<T>(a: T, b: T) {}', 'func ∘ <A, B: C<D<E>>>(f: A, g: B) {}', 'func ==<T: A<B>>(a: T, b: T) {}', 'func < <T>(a: T, b: T) {}', 'func <<T>(a: T, b: T) {}', 'func ..<(a: A, b: A) {}', 'func /(a: A, b: A) -> A { a.b/a.c }', 'func <=', '  (a: A, b: A) {}'),
      ['≤', '√', '•', '∘', '==', '<', '<', '..<', '/', '<='],
    );
  });

  it('表情符號名稱', () => {
    assert.deepStrictEqual(names('swift', 'func 👍🏽() {}', 'struct A😀b {', '  func c👨‍👩‍👧d() {}', '}'), ['👍🏽', 'A😀b', 'A😀b.c👨‍👩‍👧d']);
  });

  it('屬性跨行、有型別參數，或夾在修飾字之間；少見的修飾字', () => {
    assert.deepStrictEqual(
      swift('@available(', '  iOS 13,', '  *', ') public func a() {', '}', '@B<C<D>>(e: (f(g(h)))) @I.J struct K {', '  public @discardableResult __consuming func l() {', '  }', '  nonisolated(nonsending) func m() async {', '  }', '  __shared func n() {', '  }', '  @objc(o:)private func p() {', '  }', '}'),
      ['a 1-5', 'K 6-15', 'K.l 7-8', 'K.m 9-10', 'K.n 11-12', 'K.p 13-14'],
    );
  });

  it('名稱、init、deinit 的下一行才是括號', () => {
    assert.deepStrictEqual(swift('class', '  A', '{', '  init', '  (x: Int)', '  {', '  }', '  isolated deinit', '  {', '  }', '  func', '    b', '    <T>', '    (x: T)', '  {', '  }', '}'), ['A 1-17', 'A.init 4-7', 'A.deinit 8-10', 'A.b 11-16']);
  });

  it('init 後面有空格的問號；屬性的 init 存取器不是建構子', () => {
    assert.deepStrictEqual(
      swift('struct A {', '  init ?(b: B) {', '  }', '  init ! <C>(c: C) {', '  }', '  var d: D {', '    init {', '    }', '    get { 1 }', '  }', '  var e: E {', '    @storageRestrictions(initializes: f)', '    init(newValue) {', '    }', '  }', '  init() {', '  }', '  init(', '    _: G', '  )', '  {', '  }', '  @H<I >func j() {', '  }', '}'),
      ['A 1-25', 'A.init 2-3', 'A.init 4-5', 'A.d 6-10', 'A.e 11-15', 'A.init 16-17', 'A.init 18-22', 'A.j 23-24'],
    );
  });

  it('匯入單一型別、呼叫與變數不是宣告', () => {
    assert.deepStrictEqual(swift('import struct A.B', '@_exported import func C.d', 'e(', '  function: f,', '  init: g', ')', 'actor.h()', 'self.init(x: 1)', 'let i = actor', 'let j: K.Type = L.self'), []);
  });
});

describe('Swift 的計算屬性', () => {
  it('SwiftUI 的 body、get／set、單行寫法，型別內是方法、型別外是函式', () => {
    assert.deepStrictEqual(
      outline(detect(lines('struct A: View {', '  @State private var b = 1', '  var body: some View {', '    VStack {', '      Text("}")', '    }', '  }', '  private var c: String { "x" }', '  static var d: Int {', '    get { 1 }', '    set {', '      e = newValue', '    }', '  }', '}', 'var f: Int {', '  1', '}', 'func g() {', '  var h: Int { 1 }', '}'), 'swift').symbols),
      { 'class A@0-14': { 'method body@2-6': {}, 'method c@7-7': {}, 'method d@8-13': {} }, 'function f@15-17': {}, 'function g@18-20': { 'function h@19-19': {} } },
    );
  });

  it('只存值的屬性、觀察器與 protocol 的要求不算', () => {
    assert.deepStrictEqual(
      swift('protocol A {', '  var b: Int { get }', '  var c: Int { get set }', '  static var d: E { mutating get async throws(F) nonmutating set }', '  var e: G {', '    get // 說明', '  }', '}', 'class H {', '  var i: Int', '  var j: Int = 1', '  var k = { 1 }', '  var l: () -> Int = { 1 }', '  lazy var m: N = {', '    N()', '  }()', '  var o: Int { didSet { p() } }', '  @Q var r: Int {', '    @S willSet(t) {', '    }', '  }', '  var u: Int = 1 {', '    didSet { p() }', '  }', '  let v: W', '}'),
      ['A 1-8', 'H 9-26'],
    );
  });

  it('各種型別、修飾字與屬性包裝', () => {
    assert.deepStrictEqual(
      names('swift', 'class A {', '  var b: [String: [C]]? { nil }', '  var d: (E, F<G>) -> (H) -> Void { i }', '  var j: @Sendable (K) async throws -> L { m }', '  var `default`: N.O<P>! { q }', '  @ViewBuilder var r: some S<T> & U { v }', '  @available(iOS 13, *) public private(set) class var w: X { y }', '  override final var z: Int { get async throws { 1 } }', '  weak var aa: BB? { cc }', '  nonisolated(unsafe) static var dd: any EE { ff }', '  var gg : Int{ 1 }', '  var 名稱: Int { _read { yield 1 } }', '  @objc', '  dynamic var hh: Int { @inlinable get { 1 } }', '}'),
      ['A', ...['b', 'd', 'j', '`default`', 'r', 'w', 'z', 'aa', 'dd', 'gg', '名稱', 'hh'].map((name) => `A.${name}`)],
    );
  });

  it('型別或左大括號寫在下一行', () => {
    assert.deepStrictEqual(
      swift('var a: Int', '{', '  1', '}', 'var b:', '  C<D>', '{', '}', 'var e: F', '  & G', '  .H {', '}', 'var i: (J)', '  -> K {', '}', 'var', '  l: M {', '}'),
      ['a 1-4', 'b 5-8', 'e 9-12', 'i 13-15', 'l 16-18'],
    );
  });

  it('屬性裡的函式列在屬性下面', () => {
    assert.deepStrictEqual(swift('struct A {', '  var b: Int {', '    func c() -> Int {', '      1', '    }', '    return c()', '  }', '}'), ['A 1-8', 'A.b 2-7', 'A.b.c 3-5']);
  });

  it('還沒打完的屬性不會吃到後面的程式', () => {
    assert.deepStrictEqual(
      swift('struct A {', '  var', '  var b:', '  var c: Int', '  func d() {', '  }', '  var e: F<', '  var g: Int { 1 }', '  var h: Int {', '  }', '}', 'func i() {', '  var j:', '  if k {', '  }', '  var l: Int', '  (m, n) = o { 1 }', '}'),
      ['A 1-11', 'A.d 5-6', 'A.g 8-8', 'A.h 9-10', 'i 12-18'],
    );
  });

  it('屬性還沒有右大括號時，範圍到檔案結尾', () => {
    assert.deepStrictEqual(swift('var a: Int {', '  b', '  c'), ['a 1-3']);
  });
});

describe('Swift 的範圍', () => {
  it('回傳型別、throws、where 寫在下一行', () => {
    assert.deepStrictEqual(
      swift('func a(x: Int)', '    -> Int {', '}', 'func b(x: Int)', '    async', '    throws(C)', '    -> D {', '}', 'func e()', '    rethrows -> F', '    where G: H,', '          I == J', '{', '}', 'func k<', '  L: M,', '  N', '>(', '  x: L', ') -> N {', '}', 'func o() ->', '  @MainActor', '  () -> P', '{', '}', 'extension Q', '  : R', '  , S', '  where T: U', '{', '}', 'struct V: @W(x) @unchecked', '  X {', '}'),
      ['a 1-3', 'b 4-8', 'e 9-14', 'k 15-21', 'o 22-26', 'Q 27-32', 'V 33-35'],
    );
  });

  it('protocol 裡沒有內容的宣告', () => {
    assert.deepStrictEqual(
      swift('protocol A: AnyObject {', '  func b()', '  func c()', '    throws -> D', '', '  // x', '  func e() -> F', '    where G: H', '  init(x: Int)', '  init?', '    (y: Int)', '  static func == (a: Self, b: Self) -> Bool', '  var i: Int { get }', '  @objc optional func j(k: L) -> M?', '  associatedtype N', '}'),
      ['A 1-16', 'A.b 2-2', 'A.c 3-4', 'A.e 7-8', 'A.init 9-9', 'A.init 10-11', 'A.== 12-12', 'A.j 14-14'],
    );
  });

  it('還沒打完的宣告不會吃到後面的程式', () => {
    assert.deepStrictEqual(swift('struct A', '', 'func b() {', '}', 'class C:', 'func d() {', '}', 'func e() ->', 'struct F {', '  func g(', '}'), ['A 1-1', 'b 3-4', 'C 5-5', 'd 6-7', 'e 8-8', 'F 9-11', 'F.g 10-10']);
  });

  it('預設值有閉包、回傳型別有註記與集合', () => {
    assert.deepStrictEqual(swift('func a(b: () -> Int = { 1 }, c: [D: E] = [:]) -> [F<G>: (H) -> I]? {', '}', 'func j() -> some K<L> & M {', '}', 'subscript(n: Int) -> Int { 1 }', 'func o() -> (@escaping (P) -> Void) -> Void { { q in }', '}'), ['a 1-2', 'j 3-4', 'o 6-7']);
  });
});

describe('Swift 的字串與正規式', () => {
  it('正規式裡的括號、引號與跳脫的斜線', () => {
    assert.deepStrictEqual(
      swift('func a() {', '  let b = /[{"]/', '  c(/"\\/{/, /\\(/)', '  let d = #/ "{ / /#', '  let e = #/', '    { "', '  /#', '  return /{/', '}', 'func f() {', '  let g = h / i { "}" } / j', '  let k = l.m/n + (o)/p', '  reduce(1, /)', '  q(x: /, "{")', '}', 'func r() {', '}'),
      ['a 1-9', 'f 10-15', 'r 16-17'],
    );
  });

  it('斜線後面接註解，或當成運算子傳入時不是正規式', () => {
    assert.deepStrictEqual(
      swift('func a() {', '  let b = /c// {', '  let d = /e/* { */', '  let f = "/" + g(/, "{/") // {', '  h(action: /I.j, path: "/{") { }', '  k(state: \\.l, action: /M.n) {', '  }', '  let p = q!/2 + r("{") / 3, s = t?/2 + "/"', '  u(/* v */ /{/)', '}', 'func o() {', '}'),
      ['a 1-10', 'o 11-12'],
    );
  });

  it('多行字串、原始字串、巢狀插值與註解', () => {
    assert.deepStrictEqual(
      swift('func a() {', '  b("\\(c("}") ?? "\\(d { "{" })")")', '  e(#"{ \\(" "#, #"\\#(f("}"))"#)', '  g("""', '    { \\(h(', '      "}")) "', '    """)', '  i("\\(j /* ) " */)")', '  /* { /* } */ " */', '}', 'func k() {', '}'),
      ['a 1-10', 'k 11-12'],
    );
  });

  it('只含引號的單行原始字串不是多行字串的開頭', () => {
    assert.deepStrictEqual(swift('func a() {', '  b(#"""#, #""""{""""#)', '  c(##"""# {"##)', '  d(#"""', '    { """ "', '    """#)', '}', 'func e() {', '}'), ['a 1-7', 'e 8-9']);
  });

  it('沒有結尾的字串只影響那一行', () => {
    assert.deepStrictEqual(swift('func a() {', '  b("{', '}', 'func c() {', '  d(#/{)', '}', 'func e() {', '}'), ['a 1-3', 'c 4-6', 'e 7-8']);
  });
});

describe('Kotlin、Swift 的檔案開頭、結尾與換行', () => {
  const samples: [string, string[], string[]][] = [
    ['kotlin', ['class A :', '  B {', '  fun c() = d(', '    1', '  )', '}', 'fun e() = f(', '  1', ')'], ['A 1-6', 'A.c 3-5', 'e 7-9']],
    ['kotlin', ['class A :', '  B'], ['A 1-2']],
    ['kotlin', ['fun a() = b', '  .c()'], ['a 1-2']],
    ['swift', ['protocol A {', '  func b()', '    -> C', '}', 'func d()', '  -> E {', '}'], ['A 1-4', 'A.b 2-3', 'd 5-7']],
    ['swift', ['func a(', '  b: C', ')'], ['a 1-3']],
  ];

  it('CRLF、BOM、檔尾沒有換行，範圍都一樣', () => {
    for (const [languageId, lines, expected] of samples) {
      for (const text of [`${lines.join('\n')}\n`, lines.join('\n'), `${lines.join('\r\n')}\r\n`, lines.join('\r\n'), `\ufeff${lines.join('\n')}`]) {
        const found = detect(text, languageId).symbols.flatMap((s) => [s, ...s.children]).map((s) => `${s.path} ${s.startLine + 1}-${s.endLine + 1}`);
        assert.deepStrictEqual(found, expected, JSON.stringify(text));
      }
    }
  });

  it('空檔與只有註解的檔案', () => {
    for (const languageId of ['kotlin', 'swift']) {
      for (const text of ['', '\n', '// fun a() {}', '/* class A {', '"""\nfun a() {}\n']) {
        assert.deepStrictEqual(detect(text, languageId).symbols, [], text);
      }
    }
  });
});

describe('其他語言插值裡的註解', () => {
  it('註解裡的括號與引號不影響範圍', () => {
    assert.deepStrictEqual(ranges('csharp', 'class A {', '  void B() {', '    var c = $"{d /* " */}{{";', '  }', '  void E() {', '  }', '}'), ['A 1-7', 'A.B 2-4', 'A.E 5-6']);
    assert.deepStrictEqual(ranges('scala', 'object A {', '  def b() = {', '    s"${c /* " */}{"', '  }', '  def d() = {', '  }', '}'), ['A 1-7', 'A.b 2-4', 'A.d 5-6']);
    assert.deepStrictEqual(ranges('php', '<?php', 'function a() {', '  $b = "{$c[/* } " { */ 1]}";', '}', 'function d() {', '}'), ['a 2-4', 'd 5-6']);
  });
});

describe('檔尾沒有換行時，用等號或箭頭寫的函式', () => {
  it('範圍到最後一行，不是只有第一行', () => {
    const cases: [string, string[]][] = [
      ['javascript', ['const f = () => g(', '  1,', ')']],
      ['typescript', ['const f = (x: number) => g(', '  x,', ')']],
      ['scala', ['def f = g(', '  1', ')']],
      ['julia', ['f(x) = g(', '  x', ')']],
      ['kotlin', ['fun f() = g(', '  1', ')']],
    ];
    for (const [languageId, lines] of cases) {
      const [found] = detect(lines.join('\n'), languageId).symbols;
      assert.deepStrictEqual([languageId, found.name, found.endLine], [languageId, 'f', 2]);
    }
  });
});

describe('用內附的解析器核對 Kotlin、Swift', function () {
  this.timeout(60_000);

  const root = path.resolve(__dirname, '../../..');

  function truth(files: Record<string, string>): { code: number | null; out: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-truth-'));
    try {
      for (const [name, content] of Object.entries(files)) {
        fs.writeFileSync(path.join(dir, name), content);
      }
      const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'detection.mjs'), 'truth', 'kotlin', 'swift', '--dir', dir], { cwd: root, encoding: 'utf8' });
      return { code: r.status, out: `${r.stdout}${r.stderr}` };
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  }

  it('一般寫法、解析器把宣告看成運算式，或把類別標頭切斷時，都核對得到', () => {
    const { code, out } = truth({
      'a.kt': 'class A {\n  fun b() =\n    1\n\n  object C\n}\n',
      'b.kt': '@A\n@B("x")\npublic fun D.e() {\n}\n',
      'c.kt': 'class F\n@G constructor() {\n}\n',
      'a.swift': 'extension [A] {\n  init?(b: B) {\n  }\n\n  deinit {\n  }\n}\n\nprotocol C {\n  func d()\n}\n',
      'b.swift': 'let a = #"""\n  func e() {\n  }\n  """#\n',
    });
    assert.strictEqual(code, 0, out);
    assert.match(out, /Kotlin：3 個檔案、5 個函式，全部一致/);
    assert.match(out, /Swift：1 個檔案、5 個函式，全部一致\n {2}沒有核對的檔案：解析器會看錯 1 個/);
  });

  it('同一行後面的宣告沒有偵測到，不算不一致', () => {
    const { code, out } = truth({ 'a.kt': 'fun a() {}; fun b() {\n}\n', 'a.swift': 'func a() {\n}\n' });
    assert.strictEqual(code, 0, out);
    assert.match(out, /Kotlin：1 個檔案、2 個函式，全部一致/);
  });
});

describe('Kotlin、Swift 大量重複的內容', function () {
  this.timeout(30_000);

  it('沒有結尾的括號、型別參數、字串與巢狀函式不會變慢或當掉', () => {
    const parts: Record<string, string[]> = {
      kotlin: ['@a(\n', 'fun f() = a<b<c<\n', 'fun f() = fun() = ', 'fun f() = object : A by ', 'fun f() =\n', 'class A :\n', 'fun f() = a as List<\n', 'fun A<B>.', '"${', '$'],
      swift: ['@a(\n', 'func f<\n', 'func f() ->\n', '#/\n', '#', '(/a ', '#"""#', 'var a: b<\n', 'var a:\n', 'var a: b {\n', 'var a: b { get\n', 'extension [[', 'class override ', '"\\('],
    };
    for (const [languageId, repeated] of Object.entries(parts)) {
      for (const part of repeated) {
        const start = performance.now();
        detect(`${part.repeat(20_000)}\nx\n`, languageId);
        const ms = Math.round(performance.now() - start);
        assert.ok(ms < 3000, `${languageId} ${JSON.stringify(part)} 花了 ${ms} 毫秒`);
      }
    }
  });
});

describe('Swift 計算屬性的少見寫法', () => {
  it('冒號、async、throws、型別參數寫在下一行', () => {
    assert.deepStrictEqual(swift('struct S {', '  var a', '    : Int {', '    1', '  }', '  var b: ()', '    async throws -> Void {', '    {}', '  }', '  var c: Array', '    <Int> {', '    []', '  }', '}'), ['S 1-14', 'S.a 2-5', 'S.b 6-9', 'S.c 10-13']);
  });

  it('觀察器與 protocol 的要求帶有屬性、修飾字、分號或巢狀括號', () => {
    assert.deepStrictEqual(
      swift('class C {', '  var a: Int {', '    @available(iOS 16, *)', '    didSet { print(a) }', '  }', '  var b: Int { nonisolated willSet(c) { } }', '}', 'protocol P {', '  var a: Int { nonisolated get }', '  var b: Int { @available(iOS 16, *) get }', '  var c: Int { @MyMod.Attr<X>(1) get; set }', '  var d: Int { get async throws((A, B)) }', '}'),
      ['C 1-7', 'P 8-13'],
    );
  });

  it('只回傳名稱是 didSet、async 的變數，仍是計算屬性', () => {
    assert.deepStrictEqual(names('swift', 'struct S {', '  var a: Bool { didSet }', '  var b: Bool { willSet || x }', '  var c: Bool { async }', '  var d: Bool { }', '}'), ['S', 'S.a', 'S.b', 'S.c', 'S.d']);
  });

  it('正規式裡巢狀的字元集', () => {
    assert.deepStrictEqual(swift('func a() {', '  let r = /[[a-z]--[c])]}/', '  let x = 1', '}', 'func b() {', '}'), ['a 1-4', 'b 5-6']);
  });
});

describe('Kotlin 的比較、接續與建構子', () => {
  it('小於與大於之間有 && 或減號，不是型別參數', () => {
    assert.deepStrictEqual(kotlin('fun a(x: Int) = x < b && c >', '  0', 'fun d(x: Int) = x < b - c >', '  0', 'fun e() = f<T & Any, (G) -> H>()', 'fun i() {}'), ['a 1-2', 'd 3-4', 'e 5-5', 'i 6-6']);
  });

  it('呼叫的括號後面換行接大括號；沒有括號就不接', () => {
    assert.deepStrictEqual(kotlin('fun a() = Column(modifier)', '{', '  b()', '}', 'fun c() = d<E>()', '  // 說明', '  { 1 }', '  .f()', 'fun g() = (h)', '{ 1 }', 'fun i() = j.map', '{ 1 }', 'class K : L by m()', '{', '  fun n() {}', '}'), ['a 1-4', 'c 5-8', 'g 9-9', 'i 11-11', 'K 13-16', 'K.n 15-15']);
  });

  it('型別參數有函式型別、註記有巢狀括號或型別參數時，下一行的主建構子不算', () => {
    assert.deepStrictEqual(
      kotlin('class A<T : () -> Unit>', '  constructor(val f: T) {', '  fun a() {}', '}', 'class B', '  @Deprecated("x", ReplaceWith("y()"))', '  constructor(val x: Int) {', '  fun b() {}', '}', 'class C', '  @D<String>(1)', '  constructor(val x: Int) {', '  constructor() : this(1)', '}'),
      ['A 1-4', 'A.a 3-3', 'B 5-9', 'B.b 8-8', 'C 10-14', 'C.constructor 13-13'],
    );
  });

  it('Swift 的計算屬性：呼叫 get(…)、read(…) 是程式內容；throws 後面的型別不是', () => {
    assert.deepStrictEqual(swift('struct A {', '  var x: Int {', '    read(fd)', '  }', '  var y: Int { get (1) }', '  var z: Int { consuming(1) }', '  var w: Int { set(v) { a = v } get { 1 } }', '}'), ['A 1-8', 'A.x 2-4', 'A.y 5-5', 'A.z 6-6', 'A.w 7-7']);
    assert.deepStrictEqual(swift('protocol P {', '  var x: Int { get throws (MyError) }', '  var y: Int { get async throws(MyError) }', '  var z: Int { nonisolated(unsafe) get }', '}'), ['P 1-5']);
  });
});
