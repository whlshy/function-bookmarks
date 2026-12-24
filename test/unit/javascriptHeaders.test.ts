import * as assert from 'assert';
import { detect, ranges } from './helpers';

const ts = (...lines: string[]) => ranges('typescript', ...lines);

describe('TypeScript 標頭裡有註解、換行或複雜型別', () => {
  it('註解夾在型別參數、型別與參數之間', () => {
    assert.deepStrictEqual(
      ts('class A {', '  foo<T> /* a */ (x: T) {', '  }', '}', 'const b = <T> /* a */ (x: T) => {', '};', 'const c = <T>', '  (x: T) => {', '};', 'const d: Foo /* a */ <Bar> = () => {', '};', 'const e = (): string /* a */ [] => {', '};', 'const f = (): A./* a */B => {', '};', 'const g = (): A', '  .B => {', '};'),
      ['A 1-4', 'A.foo 2-3', 'b 5-6', 'c 7-9', 'd 10-11', 'e 12-13', 'f 14-15', 'g 16-18'],
    );
  });

  it('多層箭頭函式在 => 或大括號前換行', () => {
    assert.deepStrictEqual(
      ts('const a = (x: number) =>', '  (y: number) =>', '  {', '    return x + y;', '  }', 'const b = (x: number) =>', '  (y: number)', '  => {', '    return x + y;', '  }', 'const c = () => 1;', 'const d = (x) => x ? () => {', '} : () => {', '};', 'const e = 1;'),
      ['a 1-5', 'b 6-10', 'c 11-11', 'd 12-14'],
    );
  });

  it('沒有內容也沒有分號的宣告，不會把下一個函式包進來', () => {
    assert.deepStrictEqual(ts('declare function a(x: string): { b: string }', 'function c() {', '}', 'function d(x: string): void', 'function d(x: number): void;', 'function d(x) {', '}'), ['a 1-1', 'c 2-3', 'd 4-4', 'd 5-5', 'd 6-7']);
  });

  it('型別裡的函式不是函式', () => {
    assert.deepStrictEqual(
      ts(
        'class C {', '  foo: () => { a: number };', '  bar: () => { ok: boolean } = b();', '  opts: {', '    baz: () => { a: number };', '  } = {};', '}',
        'type T1 = A & {', '  foo: () => { a: number };', '};',
        'type T2 =', '  | { foo: () => { a: 1 } }', '  | {', '    foo: () => { a: number };', '  };',
        'interface I {', '  a: ({', '    foo: () => { x: number };', '  })[];', '  b: [{', '    bar: () => { y: number };', '  }];', '}',
        'function outer(opts: {', '  onClick: () => { ok: boolean };', '}, { a }: {', '  a: () => { ok: boolean };', '}): {', '  b: () => { ok: boolean };', '} {', '  const x: {', '    c: () => { ok: boolean };', '  } = y;', '}',
      ),
      ['C 1-7', 'outer 24-34'],
    );
  });

  it('物件裡的函式照樣找得到，即使前面的 interface 還沒打完', () => {
    assert.deepStrictEqual(
      ts('interface Broken {', '  x: number;', '', 'function ok() {', '  return {', '    a: (n: number) => {', '    },', '  };', '}').slice(-2),
      ['ok 4-9', 'ok.a 6-7'],
    );
    assert.deepStrictEqual(
      ts('type A = B', 'const x = {', '  a: () => {', '  },', '};', 'type C = D', 'foo(b, {', '  c: () => {', '  },', '});', 'foo(d ? e : {', '  f: () => {', '  },', '});', 'const g = d ? h() : {', '  i: () => {', '  },', '};', 'bar({ j: {', '  k: () => {', '  },', '} });'),
      ['a 3-4', 'c 8-9', 'f 12-13', 'i 16-17', 'k 20-21'],
    );
    assert.deepStrictEqual(ranges('typescriptreact', 'const a = () => (', '  <B c={{', '    d: () => {', '    },', '  }} />', ');'), ['a 1-6', 'a.d 3-4']);
  });

  it('三元運算換行時，冒號前的名稱不是函式', () => {
    assert.deepStrictEqual(ts('function a(b: boolean) {', '  return b ?', '    foo : () => {', '      return 1;', '    };', '}'), ['a 1-6']);
  });

  it('方法名稱是 catch、if、switch 等關鍵字', () => {
    assert.deepStrictEqual(
      ts('class A {', '  catch(err: unknown) {', '  }', '  switch<T>(x: T) {', '  }', '  if<T>(x: T) {', '  }', '}', 'const b = {', '  catch(error) {', '  },', '};'),
      ['A 1-8', 'A.catch 2-3', 'A.switch 4-5', 'A.if 6-7', 'catch 10-11'],
    );
    assert.deepStrictEqual(ts('class A {', '  catch (val) {', '  }', '  b() {', '    try {', '    }catch(e) {', '    }', '  }', '}'), ['A 1-9', 'A.b 4-8']);
  });

  it('連續上萬個函式型別或沒有結尾的函式不會當掉', () => {
    assert.deepStrictEqual(ts(`const f: ${'() => '.repeat(10_000)}void = () => {};`, 'function a() {', '}').slice(-1), ['a 2-3']);
    const start = performance.now();
    for (const [languageId, line] of [['shellscript', 'a() if true; then'], ['typescript', 'function a() {'], ['python', 'class A:'], ['c', 'struct a {'], ['ruby', 'class A']]) {
      const text = Array.from({ length: 5_000 }, (_, i) => `${languageId === 'python' ? ' '.repeat(i % 500) : ''}${line}`).join('\n');
      detect(text, languageId);
    }
    assert.ok(performance.now() - start < 8000, `花了 ${Math.round(performance.now() - start)} 毫秒`);
  }).timeout(20_000);

  it('程式寫到一半、少了函式的第一行時，if、while 等敘述不會變成方法', () => {
    assert.deepStrictEqual(ranges('javascript', 'const a = {', '  b() {', '  },', '    let c = this[0];', '    if(c){', '    }', '    while(c){', '    }', '  }', '};'), ['b 2-3']);
    assert.deepStrictEqual(ranges('javascript', 'visit({', '  if(node) {', '  },', '  while(node) {', '  }', '});', 'class A {', '  for(b) {', '  }', '  if(b) {', '  }', '}'), ['if 2-3', 'while 4-5', 'A 7-12', 'A.for 8-9', 'A.if 10-11']);
  });

  it('程式寫到一半、括號對不起來時，名稱是 default 的方法還在', () => {
    assert.deepStrictEqual(ranges('javascript', 'class A {', '  b() {', '    c;', '  }', '  }', '  default(value, text) {', '  }', '}'), ['A 1-5', 'A.b 2-4', 'default 6-7']);
  });
});

describe('冒號後面的函式', () => {
  it('switch 的 default、case 與標籤後面是函式宣告，用函式自己的名稱', () => {
    assert.deepStrictEqual(
      ranges('javascript', 'function a(x) {', '  switch (x) {', '    default:', '      function b(y) {', '      }', '    case 1: function* c() {', '    }', '    case d(2): async function e() {', '    }', '  }', '  outer:', '  function f() {', '  }', '}', 'top: function g() {', '}', 'switch (h) { default: {', '  default: function i() {', '  }', '} }'),
      ['a 1-14', 'a.b 4-5', 'a.c 6-7', 'a.e 8-9', 'a.f 12-13', 'g 15-16', 'i 18-19'],
    );
  });

  it('物件的屬性用屬性名稱', () => {
    assert.deepStrictEqual(
      ranges('typescript', 'export default {', '  default: function a() {', '  },', '  b:', '    function () {', '    },', '  c: async function d() {', '  },', '};', 'e({', '  f: function g() {', '  },', '});', 'switch (h) {', '  default:', '    i = {', '      j: function k() {', '      },', '    };', '}'),
      ['default 2-3', 'b 4-6', 'c 7-8', 'f 11-12', 'j 17-18'],
    );
  });
});

describe('React 與 TSX', () => {
  const tsx = (...lines: string[]) => ranges('typescriptreact', ...lines);

  it('有型別參數的元件、泛型箭頭函式與標籤裡的註解，不會讓後面的函式消失', () => {
    assert.deepStrictEqual(tsx('function A() {', '  return <List<Item> items={items} />;', '}', 'function B() {', '  return <Map<string, { a: () => void }>>{x}</Map>;', '}', 'function C() {}'), ['A 1-3', 'B 4-6', 'C 7-7']);
    for (const parameters of ['<const T,>', '<T = string>', '<T extends { a: 1 }>', '<const T extends string>']) {
      assert.deepStrictEqual(tsx(`const f = ${parameters}(x: T) => {`, '  return x;', '};', 'function after() {}'), ['f 1-3', 'after 4-4'], parameters);
    }
    assert.deepStrictEqual(tsx('function A() {', '  return (', '    <B', '      // 按下 -> 開啟', '      /* a > b "', '       */', '      onClick={c}', '    />', '  );', '}', 'function D() {}'), ['A 1-10', 'D 11-11']);
  });

  it('memo 與 forwardRef 可以包兩層', () => {
    assert.deepStrictEqual(tsx('export const A = memo(forwardRef<B, C>((props, ref) => {', '  return <b />;', '}));', 'const D = React.memo(React.forwardRef(function D(props, ref) {', '}));'), ['A 1-3', 'D 4-5']);
  });
});

describe('TypeScript 型別裡的函式不是函式', () => {
  const inside = ['foo: () => { ok: boolean };'];

  it('類別與介面的型別參數有大括號或函式型別', () => {
    assert.deepStrictEqual(ts('class A<T extends { x: number }> {', '  bar: () => { a: number };', '  foo()', '  {', '    return 1;', '  }', '  if(x: number) {', '    return x;', '  }', '}'), ['A 1-10', 'A.foo 3-6', 'A.if 7-9']);
    assert.deepStrictEqual(ts('interface A<T extends { x: number }> {', ...inside, '}', 'interface B<T extends () => void> extends C<{ a: 1 }> {', ...inside, '}', 'const D = class<T extends {}> extends E({ a: 1 })<T> {', ...inside, '  g()', '  {', '  }', '};'), ['g 9-11']);
  });

  it('as、satisfies 與型別參數裡的物件型別', () => {
    assert.deepStrictEqual(ts('const a = b as {', ...inside, '};', 'const c = d satisfies {', ...inside, '};', 'const e: Partial<{', ...inside, '}> = {};', 'function f(g: Array<{', ...inside, '}>, h: Record<string, {', ...inside, '}>) {}', 'const i = create<{', ...inside, '}>();'), ['f 10-14']);
    assert.deepStrictEqual(ts('f(a < b, {', '  g: () => {', '  },', '});', 'h(i<j, {', '  k: () => {', '  },', '});'), ['g 2-3', 'k 6-7']);
  });

  it('連續的 type 沒有分號，或型別參數有預設值', () => {
    assert.deepStrictEqual(ts('type A = number', 'type B = {', ...inside, '}', 'type C<T = string, U extends { a: 1 } = { a: 1 }> = {', ...inside, '};', 'type D = E', 'const f = {', '  g: () => {', '  },', '}'), ['g 10-11']);
  });

  it('介面還沒打完時，下面物件裡的函式照樣列出，介面自己的成員不列出', () => {
    for (const [header, end] of [['const f = {', '}'], ['const f: H = {', '}'], ['export default {', '}'], ['h({', '})'], ['h(i, {', '})'], ['h.i<J>({', '})'], ['h()({', '})'], ['const f = () => ({', '})'], ['let f = [h, l && {', '}]'], ['const f = [{', '}]'], ['const f = [1, {', '}]'], ['function k() { return {', '} }'], ['const f = h(i, [{', '}])'], ['const f = l || {', '}'], ['const f = m ? n : {', '}'], ['const f = { o: {', '} }']]) {
      const found = ts('interface A {', '  b: () => { c: number };', '  d: { e: () => { c: number } };', '  d2(p: {', '    q: () => { c: number };', '  }): void;', '', header, '  g: (): void => {', '  },', end);
      assert.deepStrictEqual(found.filter((name) => !/^[fk] /.test(name)).map((name) => name.replace(/^[fk]\./, '')), ['g 9-10'], header);
    }
  });

  it('參數可以省略時的回傳型別、箭頭函式的回傳型別', () => {
    assert.deepStrictEqual(
      ts('function a(x?: number): {', ...inside, '} {', '}', 'class B {', '  c(x?: number): {', ...inside, '  } {', '  }', '}', 'const d = (x?: number): {', ...inside, '} => {', '};', 'const e = f ? g(1) : {', '  h: () => {', '  },', '};', 'switch (i) {', '  case j(1): {', '    k = { l: 1 };', '  }', '}'),
      ['a 1-4', 'B 5-10', 'B.c 6-9', 'd 11-14', 'h 16-17'],
    );
  });
});

describe('JavaScript 的其他寫法', () => {
  it('型別參數還沒打完時，不會吃掉下一個函式', () => {
    assert.deepStrictEqual(ts('function a<T', 'function b() {', '  return 1;', '}'), ['a 1-1', 'b 2-4']);
  });

  it('三元運算換行後接 function，不是屬性', () => {
    assert.deepStrictEqual(ts('function a(b: boolean) {', '  return b ?', '    foo : function () {', '      return 1;', '    };', '}'), ['a 1-6']);
  });

  it('if、while、for 的條件後面可以直接接正規式', () => {
    assert.deepStrictEqual(ranges('javascript', 'function a(x) {', '  if (x(")")) /{/g.test(x);', '  while (x) /"{/.test(x);', '  for (const y of x) /[/{]/.test(y)', '  return (x) / 2 + "{" / 3;', '}', 'function b() {}'), ['a 1-6', 'b 7-7']);
  });

  it('裝飾器的參數有括號、寫在 export 後面；類別欄位是 function', () => {
    assert.deepStrictEqual(ts('@Dec(foo(1)) export class A {', '  @Dec(bar(baz(2)), "x") m() {}', '  n = function () {', '  };', '}', 'export @Dec(1) class B {', '}', 'export default @Dec abstract class C {', '}'), ['A 1-5', 'A.m 2-2', 'A.n 3-4', 'B 6-7', 'C 8-9']);
  });

  it('箭頭後面換行接動態 import 或 import.meta', () => {
    assert.deepStrictEqual(ts('const a = () =>', "  import('./A');", 'const b = () =>', "  import('./B').then((m) => {", '    return m.default;', '  });', 'const c = () =>', '  import.meta.url;', 'const d = () =>', "import e from 'e';"), ['a 1-2', 'b 3-6', 'c 7-8', 'd 9-9']);
  });

  it('小於與大於比較之間的物件，不是型別參數', () => {
    for (const [before, after] of [['a<b ? {', '} : c > 0;'], ['a<b && {', '} || c > 0;'], ['a<b, c = {', '}, d = b > c;']]) {
      assert.deepStrictEqual(ts('function demo(a: number, b: number, c: number) {', `  const x = ${before}`, '    onClick: () => {', '      return 1;', '    }', `  ${after}`, '}'), ['demo 1-7', 'demo.onClick 3-5'], before);
    }
    assert.deepStrictEqual(ts('const a = b<const C, D & {', '  e: () => { f: string };', '}>(1);', 'type G<T = {', '  h: () => { i: string };', '}> = T;'), []);
  });

  it('變數名稱是 interface 時，後面的大括號不是型別', () => {
    for (const header of ['for (const interface of list) {', 'if (interface in list) {', 'if (list[interface in list]) {']) {
      assert.deepStrictEqual(ranges('javascript', 'function demo(list) {', `  ${header}`, '    const h = {', '      onClick: () => {', '      }', '    };', '  }', '}'), ['demo 1-8', 'demo.onClick 4-5'], header);
    }
  });

  it('型別參數的預設值是函式型別時，回傳型別的屬性不是函式', () => {
    for (const parameters of ['<T = () => void>', '<T extends (a: number) => void,', '<']) {
      const header = parameters.endsWith('>') ? [`function foo${parameters}(): {`] : [`function foo${parameters}`, '  U', '>(): {'];
      const last = header.length + 4;
      assert.deepStrictEqual(ts(...header, '  bar: (x: number) => { y: number };', '} {', '  return z;', '}'), [`foo 1-${last}`], parameters);
    }
    assert.deepStrictEqual(ts('class A {', '  foo<T = () => void>(): {', '    bar: (x: number) => { y: number };', '  } {', '  }', '}'), ['A 1-6', 'A.foo 2-5']);
  });

  it('變數的型別裡有 memo 等名稱時，範圍照後面真正的包裝函式', () => {
    assert.deepStrictEqual(ranges('typescriptreact', 'const Foo: { memo(x: number): void } = React.memo((props) => {', '  return <div />;', '});', 'const Bar: () => A<typeof memo(1)> = memo(forwardRef((props) => {', '  return <p />;', '}));', 'function b() {', '}'), ['Foo 1-3', 'Bar 4-6', 'b 7-8']);
  });

  it('屬性名稱是 if、for 又寫在下一行時，後面的斜線是除法', () => {
    for (const name of ['if', 'for', 'while']) {
      assert.deepStrictEqual(ranges('javascript', 'function a() { const x = obj.', `                                ${name}(y) / 2; } const z = 1 / 2;`, 'function b() {', '}'), ['a 1-2', 'b 3-4'], name);
    }
  });

  it('標籤的型別參數裡有註解、引號或範本字串', () => {
    const tsx = (...lines: string[]) => ranges('typescriptreact', 'function a() {', ...lines, '}', 'function b() {', '}');
    const expected = (count: number) => [`a 1-${count + 2}`, `b ${count + 3}-${count + 4}`];
    for (const comment of ['// {', '// a > b', "// don't", '/* } */']) {
      assert.deepStrictEqual(tsx('  return <Table<', `    ${comment}`, '    string', '  > />;'), expected(4), comment);
    }
    for (const type of ['"{"', "'>'", String.raw`"a\"b"`, '`{`', '`${A<"}">}>`']) {
      assert.deepStrictEqual(tsx(`  return <Table<${type}> />;`), expected(1), type);
    }
    assert.deepStrictEqual(tsx('  return <Table<`', 'function fake() {}', '`> />;'), expected(3));
    for (const attributes of ['{...{ x: <p>{"}"} } </p>, y: /}/ }}', '/* { */ x={/"{/}', '{...a} y="{"']) {
      assert.deepStrictEqual(tsx(`  return <Table ${attributes} />;`), expected(1), attributes);
    }
    for (const space of [' ', '/* x */']) {
      assert.deepStrictEqual(tsx(`  return <Table${space}<{ a: string }> />;`), expected(1), space);
    }
  });

  it('標籤或型別參數還沒打完時，後面的函式照樣列出', () => {
    assert.deepStrictEqual(ranges('typescriptreact', 'function a() {', '  return (', '    <div', '    <span>hello</span>', '  );', '}', 'function b() {', '  return 1;', '}'), ['a 1-6', 'b 7-9']);
    assert.deepStrictEqual(ranges('typescriptreact', 'function a() {', '  return <Table<`unclosed', '}', 'function b() {', '  return 1;', '}'), ['a 1-3', 'b 4-6']);
  });

  it('比較後面接小括號或大括號的物件，不是型別參數的預設值', () => {
    assert.deepStrictEqual(ts('function demo(a: number, b: number) {', '  let c: any;', '  const x = (a<b, c = {', '    onClick: () => {', '      return 1;', '    }', '  }, b > (0));', '}'), ['demo 1-8', 'demo.onClick 4-6']);
    assert.deepStrictEqual(ts('class A<T = {', '  a: () => { b: string };', '}> {', '  c<U = {', '    d: () => { e: string };', '  }>(f: U) {', '  }', '}', 'function g<T = {', '  h: () => { i: string };', '}>() {', '}'), ['A 1-8', 'A.c 4-7', 'g 9-12']);
  });

  it('變數名稱是 interface 的三元運算；屬性與 if 之間有註解', () => {
    assert.deepStrictEqual(ranges('javascript', 'function demo(interface, obj) {', '  return interface in obj ? {', '    onClick: () => {', '    }', '  } : interface instanceof A && {', '    onBlur: () => {', '    }', '  };', '}'), ['demo 1-9', 'demo.onClick 3-4', 'demo.onBlur 6-7']);
    assert.deepStrictEqual(ranges('javascript', 'function a() { const x = obj.', '  /* comment */ // if', '  if(y) / 2; } const z = 1 / 2;', 'function b() {', '}'), ['a 1-3', 'b 4-5']);
  });

  it('產生器、有裝飾器的方法與沒有名稱的類別，型別參數的預設值不是函式', () => {
    const value = ['    a: () => { b: string };', '  }>'];
    assert.deepStrictEqual(ts('class A {', '  *gen<T = {', ...value.slice(0, 1), '  }>() {', '  }', '  @dec m<T = {', ...value.slice(0, 1), '  }>() {', '  }', '  @dec(a(1)) async *n<T = {', ...value.slice(0, 1), '  }>() {', '  }', '}'), ['A 1-14', 'A.gen 2-5', 'A.m 6-9', 'A.n 10-13']);
    assert.deepStrictEqual(ts('const C = class<T = {', ...value, '{', '};'), []);
    assert.deepStrictEqual(ts('interface I {', '  m<T = {', ...value.slice(0, 1), '  }>(): void;', '}'), []);
  });

  it('函式裡的比較運算，後面的物件不是型別參數', () => {
    for (const start of ['return a', 'yield a', 'a', 'await a']) {
      assert.deepStrictEqual(ts('function demo(a: number, b: number) {', '  let c: any;', `  ${start}<b, c = {`, '    onClick: () => {', '    }', '  }, b > (0);', '}'), ['demo 1-7', 'demo.onClick 4-5'], start);
    }
  });

  it('沒有分號、變數名稱是 interface；if 與括號之間有很長的註解', () => {
    assert.deepStrictEqual(ranges('javascript', 'function demo(interface) {', '  const x = interface', '  const obj = {', '    onClick: () => {', '    }', '  }', '}'), ['demo 1-7', 'demo.onClick 4-5']);
    assert.deepStrictEqual(ranges('javascript', 'function a() {', `  if /* ${'x'.repeat(100)} */ (x) /}/g.test(y);`, '}', 'function b() {', '}'), ['a 1-3', 'b 4-5']);
  });

  it('裝飾器的參數跨行，方法、屬性或類別接在同一行', () => {
    assert.deepStrictEqual(ts('class A {', '  @B({', '    a: b(() => (c(d((1)))))', '  }) c() {', '  }', "  @B('x', [", "    'y'", '  ]) @D() private d = () => {', '  };', '}', '@B({', '  a: () => c(1)', '}) export class E {', '}', '@B({', '  a: 1', '})', 'export class F {', '}'), ['A 1-10', 'A.c 2-5', 'A.d 6-9', 'E 11-14', 'F 18-19']);
  });

  it('類別的 static 區塊與欄位的值裡，指定變數不是類別的方法', () => {
    assert.deepStrictEqual(ts('class A {', '  static {', '    a = () => {', '    };', '  }', '  b = [() => {', '    c = () => {', '    };', '  }];', '  d = () => {', '  };', '}'), ['A 1-12', 'A.d 10-11']);
  });

  it('箭頭函式直接回傳跨行的標籤：有型別參數，或接在 && 與 ? 後面', () => {
    const tsx = (...lines: string[]) => ranges('typescriptreact', ...lines);
    assert.deepStrictEqual(tsx('const a = () =>', '  <A<{ a: string }, "{">', '    b>{() => {', '    c;', '  }}</A>;', 'const b = () => c && <A {...a} // d >', "  b='\"' />;", 'const d = (e) => e ? <A', '  b={1}', '  /> : <B', '  />;', 'const f = () => g < h', 'const i = () => j<k', 'function l() {}'), ['a 1-5', 'b 6-7', 'd 8-11', 'f 12-12', 'i 13-13', 'l 14-14']);
  });

  it('遞增、遞減與非空斷言後面的斜線是除號', () => {
    for (const value of ['a++ / 2', 'a-- / 2', 'a! / 2', 'b[0]! / 2', 'c()! / 2']) {
      for (const pattern of ['/}/', '/`/', "/'/", '/{2}"/']) {
        for (const language of ['typescript', 'typescriptreact']) {
          assert.deepStrictEqual(ranges(language, 'function x() {', `  if (${value}) ${pattern}.test(b);`, '}', 'const y = () => {', '};'), ['x 1-3', 'y 4-5'], `${value} ${pattern}`);
        }
      }
    }
    assert.deepStrictEqual(ts('function x() {', '  return!/}/.test(b);', '}', 'function y(a) {', '  return a + -/}/ || !/{/.test(a);', '}'), ['x 1-3', 'y 4-6']);
  });

  it('參數的型別是回傳物件的函式時，不是物件裡的函式', () => {
    assert.deepStrictEqual(ts('export function a(', '  b: () => { c: number },', '  d?: (e: string) => { f: () => void },', ') {', '}', 'const g = (', '  h: () => { i: number },', ') => {', '};', 'class J {', '  constructor(', '    k: () => { l: number },', '  ) {', '  }', '}'), ['a 1-5', 'g 6-9', 'J 10-15', 'J.constructor 11-14']);
  });

  it('裝飾器參數裡的方法與裝飾的方法都要列出', () => {
    const want = ['A 1-13', 'A.b 2-12', 'A.b.d 4-6', 'A.b.e 7-9'];
    assert.deepStrictEqual(ts('class A {', '  @dec({', '    c: 1,', '    d() {', '      1;', '    },', '    e: async () => {', '      1;', '    },', '  }) b(a) {', '    1;', '  }', '}'), want);
    assert.deepStrictEqual(ts('class A {', '  @dec({', '    c: 1,', '    d() {', '      1;', '    },', '    get e() {', '      1;', '    },', '  }) private async b(a) {', '    1;', '  }', '}'), want);
  });

  it('傳給函式的物件裡少一個大括號時，後面的屬性照樣是函式', () => {
    assert.deepStrictEqual(ts('a({', '  b: 1,', '  c() {', '    if (d) {', '  },', '  e: (f) => {', '  },', '});').filter((found) => found.includes('e ')), ['c.e 6-7']);
    assert.deepStrictEqual(ts('a({', '  b: 1,', '    return c;', '  },', '  d: (e) => {', '  },', '});'), ['d 5-6']);
    assert.deepStrictEqual(ts('declare function f(', '  a: () => { b: number }', ');'), ['f 1-3']);
  });

  it('驚嘆號或關鍵字後面緊接正規式', () => {
    for (const statement of ['if (a)!/}/.test(b);', 'while (a)!/}/.test(b);', 'for (;;)!/}/.test(b);', 'throw!/}/.test(b);', 'throw /}/;', 'delete!/}/.test(b);', 'const c = [...typeof /}/];', 'if (a) b = c instanceof /}/;']) {
      assert.deepStrictEqual(ts('function x() {', `  ${statement}`, '}', 'function y() {', '}'), ['x 1-3', 'y 4-5'], statement);
    }
    for (const statement of ['b = f(a)! / 2 + "}" / 3;', 'b = a.delete / 2 + "}" / 3;', 'b = a?.in / 2 + "}" / 3;', 'b = a.throw! / 2 + "}" / 3;', 'b = a[0]! / 2 + "}" / 3;']) {
      assert.deepStrictEqual(ts('function x() {', `  ${statement}`, '}', 'function y() {', '}'), ['x 1-3', 'y 4-5'], statement);
    }
    assert.deepStrictEqual(ts('export default /}/;', 'function y() {', '}'), ['y 2-3']);
  });

  it('沒寫回傳型別的多載與抽象方法，參數的函式型別不是函式', () => {
    assert.deepStrictEqual(ts('class C {', '  constructor(', '    a: () => { b: number }', '  );', '  m(', '    a: () => { b: number }', '  );', '  m(a: any) {', '  }', '}'), ['C 1-10', 'C.m 8-9']);
    assert.deepStrictEqual(ts('abstract class C {', '  abstract m(', '    a: () => { b: number }', '  );', '  abstract n<T>(', '    a: (t: T) => { b: number },', '  )', '  abstract o<T, U = () => void>(', '    a: () => { b: number }', '  );', '}', 'declare function p<T = (x: 1) => void>(', '  a: () => { b: number }', ');'), ['C 1-11', 'p 12-14']);
  });
});
