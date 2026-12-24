import * as assert from 'assert';
import { ranges } from './helpers';

const cs = (...lines: string[]) => ranges('csharp', ...lines);

describe('C# 的方法寫法', () => {
  it('明確實作介面的方法', () => {
    assert.deepStrictEqual(
      cs('class A : IB {', '  void IDisposable.Dispose() {', '  }', '  IEnumerator<T> IEnumerable<T>.GetEnumerator() => x;', '  async Task<int> N.IC<int, string>.Run<T>(int a) {', '  }', '}'),
      ['A 1-7', 'A.Dispose 2-3', 'A.GetEnumerator 4-4', 'A.Run 5-6'],
    );
  });

  it('回傳型別有巢狀型別、global::、指標、元組或獨立一行', () => {
    assert.deepStrictEqual(
      cs('class A {', '  public Dictionary<K, V>.Enumerator B() {', '  }', '  global::System.Data.DataTable C() {', '  }', '  unsafe int* D() {', '  }', '  unsafe delegate*<int, void> E() {', '  }', '  public static Task<(int a,', '    string b)>', '    F(int x) {', '  }', '  static (int,', '    Action<int>? c) G()', '  {', '  }', '  int[]?', '  H()', '  {', '  }', '  [Attr(new[] { 1 }, X[0])] void I() {', '  }', '}'),
      ['A 1-24', 'A.B 2-3', 'A.C 4-5', 'A.D 6-7', 'A.E 8-9', 'A.F 12-13', 'A.G 15-17', 'A.H 18-21', 'A.I 22-23'],
    );
  });

  it('型別參數有屬性、跨行，或和名稱不在同一行', () => {
    assert.deepStrictEqual(
      cs('class A {', '  public virtual B<T> C', '    <[Members(E.All | E.B)] T>(', '    int x)', '    where T : class', '  {', '  }', '  public static Func<D, T1, T2> E<', '    D,', '    T1, T2>(', '    int x) where D : F', '    => x;', '  int G<T>', '    (T x) {', '  }', '}'),
      ['A 1-16', 'A.C 2-7', 'A.E 8-12', 'A.G 13-15'],
    );
  });

  it('=> 後面的運算式換行、接 switch 或物件內容時，範圍到分號', () => {
    assert.deepStrictEqual(
      cs('class A {', '  int B(int x) => x switch', '  {', '    1 => 2,', '    _ => 3', '  };', '  C[] D()', '    => new[]', '    {', '      new C { E = 1 },', '    }.F();', '  G H()', '    => x', '#pragma warning disable X // y', '      .I()', '#pragma warning restore X', '      .J();', '  bool K(L l) => l', '    is M', '    and not N;', '  void O() => p', '    (1);', '}'),
      ['A 1-23', 'A.B 2-6', 'A.D 7-11', 'A.H 12-17', 'A.K 18-20', 'A.O 21-22'],
    );
    assert.deepStrictEqual(ranges('dart', 'int a(x) => switch (x)', '{', '  1 => 2,', '};', 'int b() => c', '    as int;', 'int d() => 1;'), ['a 1-4', 'b 5-6', 'd 7-7']);
  });

  it('=> 還沒打分號時，不會吃掉下一個方法', () => {
    assert.deepStrictEqual(cs('class A {', '  int B() => x', '  int C() => y;', '', '  int D() => x', '', '  void E() {', '  }', '}'), ['A 1-9', 'A.B 2-2', 'A.C 3-3', 'A.D 5-5', 'A.E 7-8']);
  });

  it('運算子、轉換運算子與解構子', () => {
    assert.deepStrictEqual(
      cs('class A {', '  public static bool operator ==(A a, A b) {', '  }', '  public static implicit operator string(A a) => "";', '  public static explicit operator checked B<int>(A a) {', '  }', '  static A IAdd<A>.operator +(A a, A b) => a;', '  public static bool operator true(A a) {', '  }', '  ~A() {', '  }', '}'),
      ['A 1-12', 'A.operator == 2-3', 'A.operator string 4-4', 'A.operator checked B<int> 5-6', 'A.operator + 7-7', 'A.operator true 8-9', 'A.~A 10-11'],
    );
  });

  it('呼叫、欄位與區域函式不算類別的方法', () => {
    assert.deepStrictEqual(cs('class A {', '  B c = new B(1) { D = 2 };', '  Func<int> e = F(x => { return 1; });', '  int G { get { return H(1); } }', '  void I() {', '    int J(int x) {', '    }', '    if (a)', '      K(1);', '    return L(x) switch {', '    };', '  }', '  int M(int x);', '}'), ['A 1-14', 'A.I 5-12']);
  });

  it('基底型別分散在條件編譯裡', () => {
    assert.deepStrictEqual(cs('class A : B, C<D>', '#if X', '    , E', '#endif', '{', '    void F() {', '    }', '}'), ['A 1-8', 'A.F 6-7']);
  });

  it('名稱、型別參數或參數的括號寫在下一行', () => {
    assert.deepStrictEqual(cs('public abstract class', '    A<T, U> : B', '{', '  public A', '  (', '    int x', '  )', '  {', '  }', '}', 'class', 'void C() {', '}'), ['A 1-10', 'A.A 4-9']);
  });

  it('縮排是不換行空白或全形空白', () => {
    assert.deepStrictEqual(cs('namespace N', '{', '\u00a0 \u00a0 public class A', '  {', '\u3000\u3000void\u00a0B() {', '    }', '  }', '}'), ['N 1-8', 'N.A 3-7', 'N.A.B 5-6']);
    assert.deepStrictEqual(ranges('typescript', '\u00a0\u00a0function\u00a0a() {', '\u00a0\u00a0}'), ['a 1-2']);
  });
});

describe('C# 的插值字串', () => {
  const inside = (...literal: string[]) => cs('class A {', '  string B() {', '    return ' + literal[0], ...literal.slice(1), '    ;', '  }', '  void C() {', '  }', '}').map((s) => s.replace(/ .*-/, ' '));
  const ends = (lines: number) => [`A ${lines + 7}`, `A.B ${lines + 4}`, `A.C ${lines + 6}`];

  it('插值裡可以再有字串、大括號與換行', () => {
    for (const literal of [
      ['$"{a["{"]}"'],
      ['$"{(b', '  ? "}" : "{")}"'],
      ['$@"', "{c.D} '{(", '  e ? " {" : ""', ')}"'],
      ['@$"\\{f("}")}\\"'],
      ['$"{{ {g:yyyy}}}" + "{"'],
      ['$"{h.Select(i => { return "}"; })}"'],
      ['$"{\'}\'}{j::K}{(l ? 1 : 2):N2}"'],
      ['$"\\"{m}{{"'],
      ['$"{$"{n}{"}"}"}{"'],
    ]) {
      assert.deepStrictEqual(inside(...literal), ends(literal.length), literal.join('\n'));
    }
  });

  it('三個引號的字串', () => {
    for (const literal of [['"""', '{ " "" }', '"""'], ['$"""', '{o} " { }}', '"""'], ['$$"""', '{ {{p("}")}} } "', '"""'], ['""""', '""" {', '""""'], ['$"""{ q("{") }"""']]) {
      assert.deepStrictEqual(inside(...literal), ends(literal.length), literal.join('\n'));
    }
  });

  it('還沒打完的字串只影響那一行', () => {
    assert.deepStrictEqual(inside('$"{a'), ends(1));
    assert.deepStrictEqual(inside('$"a {'), ends(1));
  });
});

describe('C# 屬性裡的程式', () => {
  it('get、set、add 裡的敘述與區域函式不是類別的方法', () => {
    assert.deepStrictEqual(
      cs('class A {', '  public int P {', '    get {', '      if (ready)', '        lock (sync) { return 1; }', '      else', '        foreach (var x in list) { return x; }', '      if (ok)', '        using (var s = Open()) { return 2; }', '      if (a', '        && b) if (c) { return 1; }', '      int Local() { return 42; }', '      return 0;', '    }', '  }', '  public event E F { add { G(x); H() ; } remove { } }', '  void I() {', '  }', '  record J(int K = 1) { int L() => 1; }', '}'),
      ['A 1-20', 'A.I 17-18', 'A.J 19-19'],
    );
    assert.deepStrictEqual(cs('class A<T>', '  where T : new()', '{', '  int B() { return 1; }', '}', 'interface C { ', '  int D();', '}', 'record struct E(int F, List<(int, int)> G)', '{', '  E H() => this;', '}'), ['A 1-5', 'A.B 4-4', 'C 6-8', 'E 9-12', 'E.H 11-11']);
  });

  it('箭頭後面換行接同樣縮排的小括號', () => {
    assert.deepStrictEqual(cs('class A {', '  int B() => C', '  (', '    1', '  );', '  int D() => 0;', '}'), ['A 1-7', 'A.B 2-5', 'A.D 6-6']);
  });

  it('主要建構子的參數有大括號時，型別裡的方法照樣列出', () => {
    assert.deepStrictEqual(
      cs('record Person(', '  [property: MyAttr(new[] { "a", "b" })] string Name', ') {', '  public void Greet() {', '  }', '}', 'class Foo([Attr(new[] { 1, 2 })] int x) : Base(new[] { x }) {', '  public Foo() : this(1) { }', '  public static Foo operator +(Foo a, Foo b) => a;', '}'),
      ['Person 1-6', 'Person.Greet 4-5', 'Foo 7-10', 'Foo.Foo 8-8', 'Foo.operator + 9-9'],
    );
  });

  it('方法的型別限制是 class、struct 時，裡面的區域函式不是類別的方法', () => {
    assert.deepStrictEqual(cs('class A {', '  void B<T>() where T : class', '  {', '    static int C(int v) { return v; }', '  }', '  void D<T, U>() where T : struct where U : class {', '    static int E(int v) { return v; }', '  }', '}'), ['A 1-9', 'A.B 2-5', 'A.D 6-8']);
  });

  it('變數名稱是 record 時，區塊裡的區域函式不是類別的方法', () => {
    for (const header of ['foreach (var record in new[] { 1, 2 })', 'if (record is Foo && items.Any(y => { return true; }))', 'if (record is Item x)']) {
      assert.deepStrictEqual(cs('class A {', '  public int P {', '    get {', `      ${header} {`, '        static int Local(int v) { return v; }', '      }', '      return 0;', '    }', '  }', '}'), ['A 1-10'], header);
    }
  });

  it('類別裡有還沒關的大括號時，後面的方法照樣列出', () => {
    assert.deepStrictEqual(cs('class A {', '  {', '  void B() {', '  }', '  [Fact] ${', '  void C() {', '  }', '}'), ['A 1-8', 'A.B 3-4', 'A.C 6-7']);
  });

  it('另一個類別有還沒關的大括號時，已經寫完的類別不受影響', () => {
    assert.deepStrictEqual(cs('class A {', '  public int P {', '    get {', '      static int Local(int v) { return v; }', '      return Local(1);', '    }', '  }', '}', 'class B {', '  void N() {', '    if (x) {', '  }', '}'), ['A 1-8', 'B 9-13', 'B.N 10-13']);
  });

  it('類別的標頭改到一半時，裡面的方法照樣列出；存取子裡的區域函式仍然不列', () => {
    const body = ['  {', '    public int P {', '      get { int Local(int v) { return v; } return Local(1); }', '    }', '    void M() {', '    }', '  }', '}'];
    for (const header of ['', 'publi', 'public class', 'public class {{ name }} : B', 'public class <%= name %>', 'class ${name}', ': B<int>']) {
      const found = cs('namespace N {', 'class Outer {', `  ${header}`, ...body, '}').map((line) => line.split(' ')[0].split('.').pop());
      assert.ok(found.includes('M') && !found.includes('Local'), `${header}：${found.join('、')}`);
    }
  });

  it('類別改名時，還沒改名的建構子照樣列出', () => {
    assert.deepStrictEqual(cs('class Renamed {', '  public Old(int x) {', '  }', '  internal Old() => a = 1;', '}'), ['Renamed 1-5', 'Renamed.Old 2-3', 'Renamed.Old 4-4']);
  });

  it('類別標頭下一行的呼叫不是方法', () => {
    assert.deepStrictEqual(cs('class A : B', 'ATTR(x)', '{', '  void C() {', '  }', '}'), ['A 1-6', 'A.C 4-5']);
  });

  it('類別標頭多一個右括號時，裡面的方法與建構子照樣列出', () => {
    assert.deepStrictEqual(cs('namespace N {', '  class A : B )', '  {', '    public A(int x) {', '    }', '    void C() => D();', '  }', '}'), ['N 1-8', 'N.A 2-7', 'N.A.A 4-5', 'N.A.C 6-6']);
  });

  it('回傳型別是元組的屬性，修飾字不是建構子', () => {
    assert.deepStrictEqual(cs('class A {', '  public (int, string) B => (1, "a");', '  private (int a, int b) C { get; } = (1, 2);', '  private readonly (int, int) D = e => e;', '  internal static volatile (int, int) F = g => g;', '  public A(int x) => a = x;', '}'), ['A 1-7', 'A.A 6-6']);
  });

  it('回傳元組的屬性有 new、ref 等修飾字時，不是建構子', () => {
    for (const word of ['new', 'ref', 'static ref', 'static new', 'file', 'scoped', 'event', 'delegate']) {
      assert.deepStrictEqual(cs('class A {', `  public ${word} (int, string) B => (1, "a");`, `  public ${word} (int a, int b) D { get; } = (1, 2);`, '  public A(int x) {', '  }', '}'), ['A 1-6', 'A.A 4-5'], word);
    }
  });
});
