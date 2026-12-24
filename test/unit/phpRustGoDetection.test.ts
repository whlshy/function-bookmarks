import * as assert from 'assert';
import { ranges } from './helpers';

const php = (...lines: string[]) => ranges('php', '<?php', ...lines);
const rust = (...lines: string[]) => ranges('rust', ...lines);
const go = (...lines: string[]) => ranges('go', ...lines);

describe('PHP 的函式寫法', () => {
  it('單行註解到 ?> 為止', () => {
    assert.deepStrictEqual(php('function a() { ?>', '<b>{</b>', '<?php // 說明 ?>', '<b>} x</b>', '<?php # 說明 ?> }', '<?php }', 'function b() {', '}'), ['a 2-7', 'b 8-9']);
  });

  it('方法裡的匿名類別', () => {
    assert.deepStrictEqual(php('class A {', '  public function b() {', '    return new class extends C {', '      public function d(): int {', '      }', '      protected static function e() {', '      }', '    };', '  }', '}'), ['A 2-11', 'A.b 3-10', 'A.b.d 5-6', 'A.b.e 7-8']);
  });

  it('大小寫不同、屬性在同一行、名稱是任何非英文字元、預設值有大括號', () => {
    assert.deepStrictEqual(
      php('Final Class A {', "  #[Route('/x', methods: ['GET'])] Public Function b(", '    public string $c { get => 1; },', '    $d = new E(fn() => 1),', '  ) {', '  }', '  abstract function f($g);', '}', 'FUNCTION €uro·x() {', '}'),
      ['A 2-9', 'A.b 3-7', '€uro·x 10-11'],
    );
  });
});

describe('Rust 的函式與 impl', () => {
  it('impl 的對象是參考、陣列、元組、dyn 或函式', () => {
    assert.deepStrictEqual(
      rust("impl<'a, T: Read + ?Sized> Read for &'a mut T {", '  fn a() {', '  }', '}', 'impl<T> S for [T; 0] {}', 'impl<A, B> P for (A, B) where A: B {', '}', "impl Q for dyn R + 'static {}", 'impl<F: Fn(A) -> B> T for F {}', 'impl U for fn(A) -> B {}', 'impl V for *const W<X> {}', 'impl [Y] {', '}', 'impl dyn Z<A> {', '}', 'unsafe impl !Send for ::a::B<C>::D<E> {}', 'impl<T> A for <T as B>::C {}', "impl<'a> D for E<[T; 0]> {}", "impl<'a> D for E + 'a {}", 'macro_rules! d { () => { impl<R> $e<R> {', '} } }'),
      ["Read for &'a mut T 1-4", "Read for &'a mut T.a 2-3", 'S for [T; 0] 5-5', 'P for (A, B) 6-7', "Q for dyn R + 'static 8-8", 'T for F 9-9', 'U for fn(A) -> B 10-10', 'V for *const W<X> 11-11', '[Y] 12-13', 'dyn Z<A> 14-15', '!Send for ::a::B<C>::D 16-16', 'A for <T as B>::C 17-17', 'D for E 18-18', "D for E + 'a 19-19", 'd 20-21'],
    );
  });

  it('impl 的標頭跨好幾行', () => {
    assert.deepStrictEqual(
      rust('impl<', '    F1: FnMut(A) -> B,', '    F2,', '> T<I> for F<F1, F2>', 'where', '    F2: C,', '{', '  fn a() {', '  }', '}', 'impl<K> std::ops::Deref', '    for G<K>', '{', '}', 'impl<K, const N: usize>', '    H<K, { N + 1 }>', '{', '}'),
      ['T<I> for F 1-10', 'T<I> for F.a 8-9', 'std::ops::Deref for G 11-14', 'H 15-18'],
    );
  });

  it('參數與常數參數裡的位移、比較不影響範圍', () => {
    assert.deepStrictEqual(
      rust('fn a(x: [u8; 1 << 4]) {', '}', 'fn b() -> [u8; 1 << 4] {', '}', 'fn c() -> B<{ 1 < 2 }> {', '}', 'fn d(x: [u8; 16 >> 1]) -> B<{ 1 + 2 }> {', '}', 'fn e<F: Fn() -> bool>(f: F) -> C<D<{ 1 }>, E> {', '}'),
      ['a 1-2', 'b 3-4', 'c 5-6', 'd 7-8', 'e 9-10'],
    );
  });

  it('回傳型別的 impl 獨立一行時不是區塊', () => {
    assert.deepStrictEqual(rust('fn a(', ') ->', "    impl B<C = (D, E)> + '_ {", '}', 'fn f(', '    g: &', '    impl H) {', '}'), ['a 1-4', 'f 5-8']);
  });

  it('屬性在同一行、名稱是關鍵字', () => {
    assert.deepStrictEqual(rust('#[test] fn a() {', '}', '#[cfg(all(test, not(b[0])))] #[inline] pub(in crate::c) fn r#type() {', '}', '#[derive(D)] pub struct E {', '}'), ['a 1-2', 'r#type 3-4', 'E 5-6']);
  });
});

describe('Go 的型別與方法', () => {
  it('型別參數裡有中括號、大括號或跨行', () => {
    assert.deepStrictEqual(
      go('type A[P B[P]] struct {', '}', 'type C[S ~[]E, E interface{ D() }] interface {', '}', 'type (', '\tF[', '\t\tT any,', '\t] struct {', '\t}', '\tG struct', '\t{', '\t}', '\tH = struct {', '\t}', ')', 'func a() {', '\tb[c] = struct{}{}', '}', 'type I []struct {', '}', 'type J [2]interface{}'),
      ['A 1-2', 'C 3-4', 'F 6-9', 'G 10-12', 'a 16-18'],
    );
  });

  it('接收者有括號、逗號、型別參數或跨行；名稱在下一行', () => {
    assert.deepStrictEqual(
      go('func ((*T)) a() {', '}', 'func (t *(T),) b() {', '}', 'func (*T[P, Q]) c() {', '}', 'func (', '\tt *T,', ') d(x int) {', '}', 'func', 'e() {', '}', 'func (T) f(', ') {', '}'),
      ['T.a 1-2', 'T.b 3-4', 'T.c 5-6', 'T.d 7-10', 'e 11-13', 'T.f 14-16'],
    );
  });

  it('還沒打完的 func 不會把下一行當成名稱', () => {
    assert.deepStrictEqual(go('func', 'func a() {', '}', 'func ', 'type B struct {', '}', 'func', 'var x = 1'), ['a 2-3', 'B 5-6']);
  });

  it('type 群組還沒打完，或裡面有括號沒打完時，每個型別照樣列出', () => {
    const group = ['type (', 'A struct {', '}', 'B interface {', '}'];
    assert.deepStrictEqual(go(...group, 'func c() {', 'var (', 'z struct {', '}', ')', '}'), ['A 2-3', 'B 4-5', 'c 6-11']);
    assert.deepStrictEqual(go(...group, 'D func(', 'E struct {', '}', ')', 'func c() {', '}'), ['A 2-3', 'B 4-5', 'E 7-8', 'c 10-11']);
    assert.deepStrictEqual(go('var f = func(', 'a struct {', '},', 'b struct {', '}) {', '}', 'var (', 'g struct {', '}', ')', 'func c() {', '}'), ['c 11-12']);
  });

  it('PHP：多打一個反引號時，只影響那一行；反引號的指令可以跨行', () => {
    assert.deepStrictEqual(php('class A {', '  function b() {', '    $x = 1;`', '  }', '  /**', '   * 用 `c` 呼叫', '   */', '  function c() {', '  }', '}'), ['A 2-11', 'A.b 3-5', 'A.c 9-10']);
    assert.deepStrictEqual(php('function b() {', '  `', '}', 'function c() {', '  $x = `ls {`;', '}'), ['b 2-4', 'c 5-7']);
    assert.deepStrictEqual(php('function b() {', '  $x = `ls {', '    | grep "}" {', '    $y`;', '}', 'function c() {', '}'), ['b 2-6', 'c 7-8']);
  });

  it('PHP：反引號的指令很長，或裡面有像程式結尾、註解的行', () => {
    assert.deepStrictEqual(php('function a() {', '  $x = `echo 1', '  # comment', '  }`;', '}', 'function b() {}'), ['a 2-6', 'b 7-7']);
    assert.deepStrictEqual(php('function a() {', '  f(`echo 1', '  // comment', '  }`, 2);', '}', 'function b() {}'), ['a 2-6', 'b 7-7']);
    assert.deepStrictEqual(php('function a() {', `  $x = \`${'a'.repeat(2100)}}\`;`, '}', 'function b() {}'), ['a 2-4', 'b 5-5']);
    assert.deepStrictEqual(php('function a() {', '  $x = `ls', '}', 'function b() {', '  $y = `ls }`;', '}'), ['a 2-4', 'b 5-7']);
  });
});
