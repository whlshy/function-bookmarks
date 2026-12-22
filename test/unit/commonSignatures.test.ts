import * as assert from 'assert';
import { DetectedSymbol } from '../../src/detection/types';
import { detect } from './helpers';

const flat = (list: readonly DetectedSymbol[]): DetectedSymbol[] => list.flatMap((s) => [s, ...flat(s.children)]);
const ranges = (languageId: string, ...lines: string[]) => flat(detect(`${lines.join('\n')}\n`, languageId).symbols).map((s) => `${s.path} ${s.startLine + 1}-${s.endLine + 1}`);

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
});
