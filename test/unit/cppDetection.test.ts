import * as assert from 'assert';
import { findEnclosing, findInnermost } from '../../src/detection/engine';
import { maskText } from '../../src/detection/mask';
import { detect, names, outline, ranges } from './helpers';

const cpp = (...lines: string[]) => ranges('cpp', ...lines);

describe('C／C++ 的函式寫法', () => {
  it('回傳型別獨立一行', () => {
    assert.deepStrictEqual(
      cpp('static void', 'foo(int a)', '{', '}', 'Datum', 'bar(PG_FUNCTION_ARGS)', '{', '}', 'const struct x *', 'baz (a)', '{', '}', 'unsigned char', '*qux(void) {', '}', 'std::vector<int>', 'A::list() const', '{', '}', 'static __inline__ __attribute__((always_inline))', 'int one(void)', '{', '}', 'template <typename T>', 'typename A<T>::type', 'two(T x) {', '}'),
      ['foo 1-4', 'bar 5-8', 'baz 9-12', 'qux 13-15', 'A::list 16-19', 'one 21-23', 'two 25-27'],
    );
  });

  it('名稱和參數的括號不在同一行', () => {
    assert.deepStrictEqual(cpp('void Foam::a::b', '(', '    const label c', ')', '{', '}', 'Foam::a::a', '(', ')', ':', '    c(1)', '{', '}'), ['Foam::a::b 1-6', 'Foam::a::a 7-13']);
  });

  it('回傳型別或樣板參數很複雜，跨好幾行', () => {
    assert.deepStrictEqual(
      cpp('template <typename T>', 'struct A<T, void_t<decltype(f(g<h<i<T>>>()(',
        '    j<T>())))>> : k {', '  typename enable_if<', '      a<b<c<d<T>>>>::value && e<T>::value, int>::type', '  l(T x) {', '  }', '  auto m(T x) -> decltype(', '      n(x)) {', '  }', '};', 'template <typename T>', 'decltype(f(g<T>(), h<i<j<k<T>>>>()))', 'o(T x) {', '}', 'B<C{}> p(', '    int x) {', '}', 'static auto(q)(int x) {', '}'),
      ['A 2-11', 'A.l 4-7', 'A.m 8-10', 'o 14-15', 'p 16-18', 'q 19-20'],
    );
    assert.deepStrictEqual(cpp('void a() {', '  if (x)', '    foreach(b, c) {', '    }', '  else', '    foreach(b, c) {', '    }', '  x = y ||', '    foreach(b, c) {', '    }', '  d;', '  foreach(b, c) {', '  }', '}'), ['a 1-14']);
  });

  it('樣板參數或限定名稱換行，後面才是類別或函式名稱', () => {
    assert.deepStrictEqual(
      cpp('template <', '    class T,', '    class U = a<T>', '    > class b // 說明', '{', '  b() : c(1), d(2) {}', '};', 'template <template <typename> class V>', 'struct e : f<g<T>::h &&', '             sizeof(T) <= 8> {};', 'bool i::', '    j(int x) {', '}', 'decltype(k(', '    l<T>())) static m(T x) {', '}', 'static enum n {', '} o(int x)', '{', '}', 'MY_TYPE', 'p(int x)', '{', '}'),
      ['b 4-7', 'b.b 6-6', 'e 9-10', 'i::j 11-13', 'm 15-16', 'n 17-18', 'o 18-20', 'p 22-24'],
    );
  });

  it('巨集獨立一行時不算在函式裡', () => {
    assert.deepStrictEqual(cpp('class A {', '  Q_OBJECT', '  A(int x) {', '  }', '  Q_DISABLE_COPY(A)', '  void b() {', '  }', '};'), ['A 1-8', 'A.A 3-4', 'A.b 6-7']);
  });

  it('型別帶有函式、限定名稱、屬性或 decltype', () => {
    assert.deepStrictEqual(
      cpp('std::function<void(int)> a(int x) {', '}', 'typename std::vector<T>::iterator b() {', '}', '[[nodiscard]] int c() {', '}', '__attribute__((visibility("default"))) std::string d() {', '}', 'static inline __attribute__((always_inline)) __m128i e(', '    int x) {', '}', 'decltype(auto) f() {', '}', '::std::string g() {', '}', 'std::map<int,', '         int> h() {', '}', 'extern "C" void i() {', '}', 'extern "C" {', 'void j() {', '}', '}', 'template <typename T> T k(T x) {', '}', 'EXPORT(int) l(void) {', '}', 'auto m() -> std::pair<int, int> {', '}'),
      ['a 1-2', 'b 3-4', 'c 5-6', 'd 7-8', 'e 9-11', 'f 12-13', 'g 14-15', 'h 16-18', 'i 19-20', 'j 22-23', 'k 25-26', 'l 27-28', 'm 29-30'],
    );
  });

  it('運算子、轉換運算子與特殊化', () => {
    assert.deepStrictEqual(
      cpp('class A {', '  void* operator new(size_t n) {', '  }', '  void operator delete[](void* p) {', '  }', '  explicit operator bool() const {', '  }', '  operator const char *() {', '  }', '  bool operator()(int a) {', '  }', '  int& operator[](int i) {', '  }', '  A& operator<<=(int i) {', '  }', '  A operator,(A b) {', '  }', '};', 'A::operator std::string() const {', '}', 'long operator""_km(long x) {', '}', 'template <> void swap<A>(A& a) {', '}', 'std::ostream& operator<<(std::ostream& o, A a) {', '}', 'template <> A<int>::A(int x) {', '}', 'int (name)(int x) {', '}'),
      ['A 1-18', 'A.operator new 2-3', 'A.operator delete[] 4-5', 'A.operator bool 6-7', 'A.operator const char * 8-9', 'A.operator() 10-11', 'A.operator[] 12-13', 'A.operator<<= 14-15', 'A.operator, 16-17', 'A::operator std::string 19-20', 'operator""_km 21-22', 'swap 23-24', 'operator<< 25-26', 'A<int>::A 27-28', 'name 29-30'],
    );
  });

  it('類別有屬性、特殊化、限定名稱，或基底在下一行', () => {
    assert.deepStrictEqual(
      cpp('struct __attribute__ ((__packed__)) a {', '};', 'class b<std::mutex> {', '  b(int x) {', '  }', '  ~b() {', '  }', '};', 'class c::d : public e {', '};', 'class f', '    : public g<h<int>::type> {', '};', 'class MY_ATTRIBUTE i final : j<void()> {', '};', 'class [[nodiscard]] k {', '};', 'class l;', 'struct m n = {', '};', 'struct o p(int a) {', '}', 'template <typename T> struct q {', '};', 'struct ALIGN(8) r {', '};', 'enum class s : unsigned char {', '};'),
      ['a 1-2', 'b 3-8', 'b.b 4-5', 'b.~b 6-7', 'c::d 9-10', 'f 11-13', 'i 14-15', 'k 16-17', 'p 21-22', 'q 23-24', 'r 25-26', 's 27-28'],
    );
  });

  it('參數寫在後面的舊式函式，以及建構子的 try', () => {
    assert.deepStrictEqual(ranges('c', 'int foo(a, b)', '    int a;', '    char *b;', '{', '}', 'static void bar(a) int a; {', '}', 'int baz(a);', 'struct x {', '};'), ['foo 1-5', 'bar 6-7', 'x 9-10']);
    assert.deepStrictEqual(cpp('class A {', '  A(int a) try : x{a} {', '  } catch (int e) {', '  } catch (...) {', '  }', '  void b() {', '    try {', '    } catch (...) {', '    }', '  }', '};', 'void c() try {', '} catch (...) {', '}'), ['A 1-11', 'A.A 2-5', 'A.b 6-10', 'c 12-14']);
  });

  it('呼叫函式不算定義', () => {
    assert.deepStrictEqual(cpp('void a() {', '  EXPECT_EQ(b(', '      std::string(102, 1), 105),', '      c);', '  if (x) {', '  }', '  std::move(func), D{});', '  for (;;) {', '  }', '  foo::bar(x)', '      .then([] {', '  });', '}'), ['a 1-13']);
    assert.deepStrictEqual(cpp('int a = foo(1);', 'int b(1);', 'struct c {', '};', 'A d(x) = {', '};', 'int e(int), f(int);', 'void g() {', '}'), ['c 3-4', 'g 8-9']);
  });

  it('GoogleTest 的測試以「套件.名稱」命名，裡面的類別與方法照樣列出', () => {
    assert.deepStrictEqual(
      cpp('TEST(Money, AddsUp) {', '  EXPECT_EQ(1, 1);', '}', 'TEST_F(MoneyTest, DISABLED_Rounds) {', '  struct A {', '    int b() { return 1; }', '  };', '}', 'TEST_P(MoneyTest,', '       LongName)', '{', '}', 'TYPED_TEST(List, Push) {', '}', 'namespace {', '  TYPED_TEST_P( List , Pop ) {', '  }', '}  // namespace'),
      ['Money.AddsUp 1-3', 'MoneyTest.DISABLED_Rounds 4-8', 'MoneyTest.DISABLED_Rounds.A 5-7', 'MoneyTest.DISABLED_Rounds.A.b 6-6', 'MoneyTest.LongName 9-12', 'List.Push 13-14', 'List.Pop 16-17'],
    );
  });

  it('和 GoogleTest 巨集同名的呼叫、宣告與定義不算測試', () => {
    assert.deepStrictEqual(cpp('#define TEST(a, b) void a##b() {', '}', 'void a() {', '  TEST(b, c);', '  if (TEST(d, e)) {', '  }', '}', 'TEST(f, "g") {', '}', 'TEST(h) {', '}', 'MY_TEST(i, j) {', '}', '// TEST(k, l) {'), ['a 3-7']);
  });
});

describe('C／C++ 的前置處理指令', () => {
  it('巨集定義的內容不是函式，也不影響後面的範圍', () => {
    assert.deepStrictEqual(names('c', '#define SLAB(name) \\', 'struct name { \\', '  int x; \\', '}; \\', 'static void init(int a) { \\', '}', '#define OPEN if (x) {', '#define TEXT "/*" /* 說明', '  還是說明 { */', 'void a() {', '  OPEN }', '}', '#error don\'t', 'void b() {', '}'), ['a', 'b']);
  });

  it('兩個分支各有一個左大括號時，只算一個', () => {
    assert.deepStrictEqual(
      ranges('c', 'void a() {', '#ifdef X', '  if (x) {', '#elif Y', '  if (y) {', '#else', '  if (z', '      && w) {', '#endif', '  }', '}', 'void b() {', '}', '#if X', 'int c(int x) {', '#else', 'int c(void) {', '#endif', '  return 1;', '}', 'void d() {', '}'),
      ['a 1-11', 'b 12-13', 'c 15-20', 'd 21-22'],
    );
  });

  it('#if 0 裡沒有寫完的程式不影響範圍，兩個分支各自完整的函式都找得到', () => {
    assert.deepStrictEqual(
      ranges('c', 'void a() {', '#if 0', '  if (x) {', '#else', '  if (y) {', '#endif', '  }', '# if A', '  if (x) {', '# if B', '  }', '# else', '  }', '# endif', '# endif', '}', '#ifdef X', 'void b() {', '}', '#else', 'void c() {', '}', '#endif', '#ifdef __cplusplus', 'extern "C" {', '#endif', 'void d() {', '}', '#ifdef __cplusplus', '}', '#endif'),
      ['a 1-16', 'b 18-19', 'c 21-22', 'd 27-28'],
    );
  });

  it('C# 與著色器也一樣', () => {
    assert.deepStrictEqual(ranges('csharp', 'class A {', "  #region B's", '  void C() {', '#if X', '    if (x) {', '#else', '    if (y) {', '#endif', '    }', '  }', '  #endregion', '  void D() {', '  }', '}'), ['A 1-14', 'A.C 3-10', 'A.D 12-13']);
    assert.deepStrictEqual(ranges('hlsl', '#define F(x) float4 g(float x) { \\', '  return x; \\', '}', 'float4 a() {', '#if X', '  if (x) {', '#else', '  if (y) {', '#endif', '  }', '}', 'float4 b() {', '}'), ['a 4-11', 'b 12-13']);
  });

  it('大量沒有結尾的內容不會變慢', () => {
    const start = performance.now();
    for (const line of ['#if X', '#else', '#define A {', '#if X {', 'int a(b', 'template<a>', 'a<b,', 'struct a : b<', 'operator ', 'static int', 'A(1) ', 'a b;', '[[a]] ']) {
      cpp(`${line}\n`.repeat(20_000));
      cpp(line.repeat(5_000));
    }
    assert.ok(performance.now() - start < 8000, `花了 ${Math.round(performance.now() - start)} 毫秒`);
  }).timeout(20_000);
});

describe('C／C++ 的前置處理指令', () => {
  it('#define 的字串有跳脫的引號，或字元是引號', () => {
    for (const value of ['"a \\" /*"', '\'"\' + "/*"', "'\\'' \"/*\"", '"a\\\\" "/*"', "don't"]) {
      assert.deepStrictEqual(ranges('cpp', `#define A ${value}`, 'void b() {}'), ['b 2-2'], value);
    }
    assert.deepStrictEqual(ranges('cpp', '#define A "a" /* b', '{ */', 'void c() {}'), ['c 3-3']);
  });

  it('只有單獨的 0 或 false 才是停用的分支，#elif 0 也算', () => {
    for (const condition of ['0 || 1', '0 == A', '1', 'A']) {
      assert.deepStrictEqual(ranges('cpp', 'void a() {', `#if ${condition}`, '  if (x) {', '#endif', '  }', '}', 'void b() {}'), ['a 1-6', 'b 7-7'], condition);
    }
    for (const off of ['0', '0 // 停用', '0 /* 停用 */', 'false']) {
      assert.deepStrictEqual(ranges('cpp', 'void a() {', `#if ${off}`, '  if (x) {', '#endif', '}', 'void b() {}'), ['a 1-5', 'b 6-6'], off);
      assert.deepStrictEqual(ranges('cpp', 'void a() {', '#if X', '  if (x) {}', `#elif ${off}`, '  if (y) {', '#endif', '}', 'void b() {}'), ['a 1-7', 'b 8-8'], off);
    }
    assert.deepStrictEqual(ranges('csharp', 'class A {', '  void B() {', '#if false || true', '    if (x) {', '#endif', '    }', '  }', '  void C() {}', '}'), ['A 1-9', 'A.B 2-7', 'A.C 8-8']);
  });
});

describe('C++ 的其他寫法', () => {
  it('樣板參數有位移，或 requires 裡有小於', () => {
    assert.deepStrictEqual(ranges('cpp', 'X<1 << 4> a() {', '  return {};', '}', 'template <typename T>', 'void b(T x) requires sizeof(T) < 8 && std::is_same_v<T, int> {', '  return;', '}', 'std::array<Y<(1 >> 2)>, 1 << 3> C::d() {}'), ['a 1-3', 'b 5-7', 'C::d 8-8']);
  });

  it('類別外的樣板建構子與解構子是方法；括號包住名稱的方法也是', () => {
    const kinds = (...lines: string[]) => outline(detect(lines.join('\n'), 'cpp').symbols);
    assert.deepStrictEqual(kinds('template <typename T>', 'A<T>::A(T x) : x_(x) {}', 'template <typename T>', 'B::A<T, 1>::~A() {}', 'template <typename T>', 'A<T>::b() {}', 'int', 'A::c() {}'), { 'method A<T>::A@1-1': {}, 'method B::A<T, 1>::~A@3-3': {}, 'function A<T>::b@5-5': {}, 'function A::c@6-7': {} });
    assert.deepStrictEqual(kinds('class A {', '  int (min)(int x) {', '  }', '  alignas(f(', '    x)) int g() {', '  }', '  struct { int a;', '  } h() {', '  }', '};', 'int (max)(int x) {}'), { 'class A@0-9': { 'method min@1-2': {}, 'method g@4-5': {}, 'method h@7-8': {} }, 'function max@10-10': {} });
  });

  it('GoogleTest 前面有沒加分號的巨集時，不會多出 TEST', () => {
    assert.deepStrictEqual(ranges('cpp', 'MY_MACRO', 'TEST(A, B) {', '}', 'MY_MACRO TEST_F(A, C) {', '}', 'int', 'TEST(int x) {', '}'), ['A.B 2-3', 'A.C 4-5', 'TEST 6-8']);
  });

  it('catch 還沒打完時，不會吃掉下一個方法', () => {
    assert.deepStrictEqual(ranges('cpp', 'class A {', '  A() try {', '  } catch (int e)', '  void b() {}', '  void c() try {', '  } catch (int e) {', '  }', '};'), ['A 1-8', 'A.A 2-3', 'A.b 4-4', 'A.c 5-7']);
  });

  it('namespace 名稱裡的 inline', () => {
    assert.deepStrictEqual(names('cpp', 'namespace A::inline B {', '}', 'namespace A::inline B::C {', '}', 'inline namespace D {', '}'), ['A::inline B', 'A::inline B::C', 'D']);
  });

  it('有前綴的多字元常值、原始字串沒有結尾', () => {
    for (const prefix of ['L', 'u', 'U', 'u8', '']) {
      assert.deepStrictEqual(ranges('cpp', 'void a() {', `  int x = ${prefix}'a{';`, '}', 'void b() {}'), ['a 1-3', 'b 4-4'], prefix);
    }
    assert.deepStrictEqual(ranges('cpp', "int x = 1'000'000;", 'void b() {}'), ['b 2-2']);
    assert.strictEqual(maskText('auto a = R"(b }', 'cpp'), 'auto a = R"    ');
  });

  it('中文的型別與函式名稱，範圍和英文一樣從回傳型別開始', () => {
    assert.deepStrictEqual(ranges('cpp', '資料_型別', '計算(int x) {', '}'), ranges('cpp', 'My_Type', '計算(int x) {', '}'));
  });

  it('標頭的下一行是全大寫的屬性巨集時，不是另一個函式', () => {
    for (const macros of ['const EXCLUSIVE_LOCKS_REQUIRED(mu_)', 'ATTR_A ATTR_B(x)', 'override ATTR(x)', 'ATTR(x)']) {
      assert.deepStrictEqual(cpp('class Counter {', '  int get()', `    ${macros}`, '  {', '    return count_;', '  }', '};'), ['Counter 1-7', 'Counter.get 2-6'], macros);
      assert.deepStrictEqual(cpp('void foo(int a) const', `  ${macros}`, '{', '}'), ['foo 1-4'], macros);
    }
    assert.deepStrictEqual(cpp('void unfinished()', '', 'BOOL Ready(int x) {', '}', 'DEFINE_THING(a)', 'BOOL WINAPI READY(int x)', '{', '}'), ['unfinished 1-1', 'Ready 3-4', 'READY 6-8']);
  });

  it('全大寫的函式接在屬性、型別呼叫或巨集後面', () => {
    for (const above of ['__attribute__((visibility("default")))', '__declspec(dllexport)', 'decltype(auto)', '_Success_(return != 0)', 'alignas(16)', 'DEFINE_THING(a)', '']) {
      for (const header of ['BOOL WINAPI MY_FUNC(int x)', 'VOID MY_FUNC(VOID (*)(int))', 'DWORD const MY_FUNC(HWND h, int)', 'VOID MY_FUNC(void)', 'DWORD volatile MY_FUNC()']) {
        assert.deepStrictEqual(cpp(above, `${header} {`, '  return 0;', '}').map((range) => range.replace(/ .*-/, ' -')), ['MY_FUNC -4'], `${above} ${header}`);
      }
    }
    assert.deepStrictEqual(cpp('VOID UNFINISHED()', '', 'DWORD const READY(int x) {', '}'), ['UNFINISHED 1-1', 'READY 3-4']);
  });

  it('標頭後面有好幾行屬性巨集', () => {
    assert.deepStrictEqual(cpp('class Counter {', '  int GET()', '    const ATTR_A ATTR_B(x)', '  {', '  }', '  int get() const EXCLUSIVE_LOCKS_REQUIRED(mu1_)', '    __attribute__((cold))', '    ATTR_A LOCKS_EXCLUDED(mu2_, b == 1)', '  {', '  }', '};'), ['Counter 1-11', 'Counter.GET 2-5', 'Counter.get 6-10']);
  });

  it('屬性巨集沒有參數，或參數裡有 and、struct', () => {
    for (const macro of ['const EXCLUSIVE_LOCK_FUNCTION()', 'ATTR_A EXCLUSIVE_LOCK_FUNCTION()', 'EXCLUSIVE_LOCK_FUNCTION()', 'ATTR_A NOEXCEPT_IF(a and b)', 'ATTR_A NOEXCEPT_IF(not x)', 'ATTR_A SIZED(sizeof(struct S))', 'LOCKS_REQUIRED(*Guard())', 'LOCKS_REQUIRED(&a->mu_, *b)']) {
      assert.deepStrictEqual(cpp('class Mutex {', '  void Lock()', `    ${macro}`, '  {', '  }', '  void Unlock() __attribute__((cold))', `    ${macro}`, '  {', '  }', '};'), ['Mutex 1-10', 'Mutex.Lock 2-5', 'Mutex.Unlock 6-9'], macro);
    }
  });

  it('全大寫的函式與建構子後面有屬性巨集', () => {
    assert.deepStrictEqual(cpp('class Foo {', '  BOOL MY_FUNC(int x)', '    ATTR_A ATTR_B(mu)', '  {', '  }', '};'), ['Foo 1-6', 'Foo.MY_FUNC 2-5']);
    assert.deepStrictEqual(cpp('BOOL MY_FUNC(void)', '  ATTR_A ATTR_B(mu)', '{', '}'), ['MY_FUNC 1-4']);
    assert.deepStrictEqual(cpp('class URL {', '  URL()', '    ATTR_A ATTR_B(mu)', '  {', '  }', '};'), ['URL 1-6', 'URL.URL 2-5']);
  });

  it('#if 與 #else 各有一個標頭、共用同一段內容時，兩個都列出，範圍都到結尾', () => {
    const body = ['  auto f = [] { return 1; };', '  if (x) {', '    y();', '  }', '}', 'void c() {}'];
    assert.deepStrictEqual(cpp('#ifdef X', 'int a(int x) {', '#else', 'int b(long x) {', '#endif', ...body), ['a 2-10', 'b 4-10', 'c 11-11']);
    assert.deepStrictEqual(cpp('#if X', 'int a(int x) {', '#elif Y', 'int b(long x)', '{', '#else', 'int d(char x) {', '#endif', ...body), ['a 2-13', 'b 4-13', 'd 7-13', 'c 14-14']);
    assert.deepStrictEqual(cpp('class A {', '#if X', '  int a(int x) {', '#else', '  int b(long x) {', '#endif', '    struct L { int z; };', '  }', '  void c() {}', '};'), ['A 1-10', 'A.a 3-8', 'A.b 5-8', 'A.b.L 7-7', 'A.c 9-9']);
    assert.deepStrictEqual(cpp('#if X', 'class A : B {', '#else', 'class A2 {', '#endif', '  void c() {}', '};'), ['A 2-7', 'A2 4-7', 'A2.c 6-6']);
    assert.deepStrictEqual(ranges('csharp', 'class A {', '#if X', '  void B() {', '#else', '  void C(int a) {', '#endif', '    D(() => { });', '  }', '  void E() { }', '}'), ['A 1-10', 'A.B 3-8', 'A.C 5-8', 'A.E 9-9']);
  });

  it('兩個函式共用同一段內容時，標頭那一行對到自己', () => {
    const { symbols } = detect(['#ifdef X', 'int a(int x) {', '#else', 'int b(long x) {', '#endif', '  y();', '}'].join('\n'), 'cpp');
    assert.deepStrictEqual([1, 3, 5].map((line) => findInnermost(symbols, line)?.name), ['a', 'b', 'b']);
    assert.deepStrictEqual([1, 3].map((line) => findEnclosing(symbols, line).map((s) => s.name)), [['a'], ['b']]);
  });

  it('共用同一段內容時，內容裡的項目找得到；標頭跨行時對到自己', () => {
    const { symbols } = detect(['#if X', 'class A : B {', '#else', 'class A2 {', '#endif', '  void c() {', '    int x = 1;', '  }', '};'].join('\n'), 'cpp');
    assert.deepStrictEqual([1, 3, 5, 6, 8].map((line) => findInnermost(symbols, line)?.name), ['A', 'A2', 'c', 'c', 'A2']);
    assert.deepStrictEqual(findEnclosing(symbols, 6).map((s) => s.name), ['c', 'A2', 'A']);
    const functions = detect(['#ifdef X', 'int a(int x) {', '#else', 'static int', 'b(long x,', '  long y) {', '#endif', '  y();', '}'].join('\n'), 'cpp').symbols;
    assert.deepStrictEqual([1, 3, 4, 5, 7].map((line) => findInnermost(functions, line)?.name), ['a', 'b', 'b', 'b', 'b']);
  });

  it('著色器的 #if 與 #else 共用同一段內容', () => {
    for (const language of ['hlsl', 'glsl']) {
      assert.deepStrictEqual(ranges(language, '#ifdef X', 'vec4 foo(float a) {', '#else', 'vec4 bar(float b) {', '#endif', '  return vec4(0, 0, 0, 1);', '}'), ['foo 2-7', 'bar 4-7'], language);
      assert.deepStrictEqual(ranges(language, '#ifdef X', 'struct A {', '#else', 'struct B {', '#endif', '  float x;', '};'), ['A 2-7', 'B 4-7'], language);
    }
    assert.deepStrictEqual(ranges('hlsl', '#ifdef X', 'cbuffer A : register(b0) {', '#else', 'cbuffer B', '{', '#endif', '  float x;', '};'), ['A 2-8', 'B 4-8']);
    assert.deepStrictEqual(ranges('glsl', '#ifdef X', 'uniform A {', '#else', 'layout(std140) uniform B {', '#endif', '  float x;', '};'), ['A 2-7', 'B 4-7']);
  });

  it('命名空間、建構子的初始值、GoogleTest、舊式參數與 catch 共用同一段內容', () => {
    assert.deepStrictEqual(cpp('#ifdef X', 'namespace A {', '#else', 'namespace B {', '#endif', '  int x;', '}'), ['A 2-7', 'B 4-7']);
    assert.deepStrictEqual(cpp('#ifdef X', 'A::A(int a) : x{a} {', '#else', 'A::A(long b) : x{b} {', '#endif', '  return;', '}'), ['A::A 2-7']);
    assert.deepStrictEqual(cpp('#ifdef X', 'A::A(int a) : x{a} {', '#else', 'B::B(long b) : x{b} {', '#endif', '  return;', '}'), ['A::A 2-7', 'B::B 4-7']);
    for (const macro of ['', 'MY_MACRO ']) {
      assert.deepStrictEqual(cpp('#ifdef X', `${macro}TEST(Suite, A) {`, '#else', `${macro}TEST(Suite, B) {`, '#endif', '  EXPECT_EQ(1, 1);', '}'), ['Suite.A 2-7', 'Suite.B 4-7'], macro);
    }
    assert.deepStrictEqual(cpp('#ifdef X', 'int foo(a) int a; {', '#else', 'int bar(b) int b; {', '#endif', '  return 1;', '}'), ['foo 2-7', 'bar 4-7']);
    assert.deepStrictEqual(cpp('void a() try {', '}', '#if X', 'catch (int e) {', '#else', 'catch (long e) {', '#endif', '}', 'void b() {}'), ['a 1-8', 'b 9-9']);
  });

  it('只有後面幾個分支開了大括號時，外層照樣到自己的結尾', () => {
    assert.deepStrictEqual(cpp('void foo() {', '#if A', '  do_nothing();', '#elif B', '  if (x) {', '#else', '  if (y) {', '#endif', '  }', '}', 'void bar() {}'), ['foo 1-10', 'bar 11-11']);
    assert.deepStrictEqual(cpp('#if A', 'int a() { return 0; }', '#elif B', 'int b(int x) {', '#else', 'int c(long x) {', '#endif', '  return 1;', '}', 'int d() {}'), ['a 2-2', 'b 4-9', 'c 6-9', 'd 10-10']);
  });

  it('每個分支都開了兩個大括號時，外層對外層、內層對內層', () => {
    assert.deepStrictEqual(cpp('#ifdef X', 'class A {', '  void f() {', '#else', 'class B {', '  void g() {', '#endif', '    return;', '  }', '};', 'void after() {}'), ['A 2-10', 'A.f 3-9', 'B 5-10', 'B.g 6-9', 'after 11-11']);
    assert.deepStrictEqual(ranges('csharp', 'class A {', '#if X', '  void B() {', '    if (x) {', '#else', '  void C() {', '    if (y) {', '#endif', '    }', '  }', '  void D() {}', '}'), ['A 1-12', 'A.B 3-10', 'A.C 6-10', 'A.D 11-11']);
  });

  it('三個分支裡有兩個同名時只列一次；沒寫 #endif 時後面的函式照樣列出', () => {
    assert.deepStrictEqual(cpp('#if X', 'int a(int x) {', '#elif Y', 'int b(long x) {', '#else', 'int a(char x) {', '#endif', '  return 1;', '}'), ['a 2-9', 'b 4-9']);
    const unfinished = cpp('#ifdef X', 'int a(int x) {', '#else', 'int b(long x) {', '  return 1;', '}', 'void c() {}');
    assert.deepStrictEqual(unfinished.filter((found) => !/\ba /.test(found)), ['b 4-6', 'c 7-7']);
    assert.deepStrictEqual(cpp('void f() {', '#if X', '  if (a) {', '#else', '  if (b) {', '  }', '}', 'void c() {}'), ['f 1-7', 'c 8-8']);
  });

  it('C# 標頭裡有陣列的大括號時，共用內容的兩個類別同一層', () => {
    const body = ['#endif', '  void M() {}', '}'];
    assert.deepStrictEqual(ranges('csharp', '#if X', 'class A(int[] x = new[] { 1 }) {', '#else', 'class B(int[] y = new[] { 2 }) {', ...body), ['A 2-7', 'B 4-7', 'B.M 6-6']);
    assert.deepStrictEqual(ranges('csharp', '#if X', 'class A(int[] x = new[] { 1 }) {', '#else', 'class A(int[] y = new[] { 2 }) {', ...body), ['A 2-7', 'A.M 6-6']);
  });

  it('檔案裡的控制字元不是大括號', () => {
    for (const ch of ['\u0001', '\u0002', '\u0008']) {
      assert.deepStrictEqual(cpp('void a() {', '  int x = 1;', '}', `void b() ${ch}`, '  return;', '  }', '#if A', '#endif'), ['a 1-3']);
    }
  });

  it('共用內容後面接 catch 時，兩個分支同一層、同名只列一次', () => {
    const body = ['#endif', '  f();', '} catch (int) {', '} catch (...) {', '}', 'void c() {}'];
    assert.deepStrictEqual(cpp('#ifdef X', 'void a() try {', '#else', 'void b() try {', ...body), ['a 2-9', 'b 4-9', 'c 10-10']);
    assert.deepStrictEqual(cpp('#ifdef X', 'void a() try {', '#else', 'void a() try {', ...body), ['a 2-9', 'c 10-10']);
    assert.deepStrictEqual(cpp('#ifdef X', 'A::A() try : x{1} {', '#else', 'A::A() try : x{2}, y(1) {', ...body), ['A::A 2-9', 'c 10-10']);
  });

  it('兩層都共用內容時，游標所在的函式包含每個分支的內外層；還在標頭時只有自己的分支', () => {
    const enclosing = (...code: string[]) => {
      const { symbols } = detect(code.join('\n'), 'cpp');
      return code.map((_line, i) => findEnclosing(symbols, i).map((s) => s.name).join(' '));
    };
    assert.deepStrictEqual(enclosing('#ifdef X', 'class A {', '  void f() {', '#else', 'class B {', '  int x;', '  void g() {', '#endif', '    return;', '  }', '  void h() {}', '};').slice(4), ['B', 'B', 'g B', 'g B', 'g f B A', 'g f B A', 'h B A', 'B A']);
    assert.deepStrictEqual(enclosing('#ifdef X', 'int a(int x) {', '#else', 'static int', 'b(long x,', '  long y) {', '#endif', '  y();', '}').slice(3), ['b', 'b', 'b', 'b', 'b a', 'b a']);
  });

  it('大量沒有收尾的 #if 不會變慢', () => {
    const start = performance.now();
    cpp('#if A\nvoid a() {\n#if B\nvoid b() {\n#else\nvoid c() {\n#endif\n'.repeat(6_000));
    assert.ok(performance.now() - start < 2000, `花了 ${Math.round(performance.now() - start)} 毫秒`);
  }).timeout(60_000);
});
