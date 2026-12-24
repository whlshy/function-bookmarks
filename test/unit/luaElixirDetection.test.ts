import * as assert from 'assert';
import { names, ranges } from './helpers';

const lua = (...lines: string[]) => ranges('lua', ...lines);
const elixir = (...lines: string[]) => ranges('elixir', ...lines);
const elixirNames = (...lines: string[]) => names('elixir', ...lines);
const inCrlf = (lines: string[]) => lines.map((line) => `${line}\r`);

describe('Lua 的函式名稱與範圍', () => {
  it('縮排不整齊時，範圍到配對的 end', () => {
    const lines = ['function M.a()', '    local x = 1', '  if x then', '  return x', 'end', 'end', 'local function b()', 'local s = 1', '  return s', '    end', 'c = function(x) if x then', 'return 1 end', '  end', 'function d() return function() end end'];
    const want = ['M.a 1-6', 'b 7-10', 'c 11-13', 'd 14-14'];
    assert.deepStrictEqual(lua(...lines), want);
    assert.deepStrictEqual(lua(...inCrlf(lines)), want);
  });

  it('內文一開始有縮排，後面的區塊靠左時，仍然到配對的 end', () => {
    assert.deepStrictEqual(lua('function a()', '    local x = 1', 'if x then', '  return x', 'end', 'end', 'function b() end'), ['a 1-6', 'b 7-7']);
  });

  it('同一行還有其他函式時，範圍到配對的 end', () => {
    assert.deepStrictEqual(lua('function a(x) b(function() end)', '  x()', 'c()', '  end'), ['a 1-4']);
  });

  it('整個檔案的內文都沒有縮排', () => {
    assert.deepStrictEqual(lua('function a()', 'function b()', 'return 1', 'end', 'if x then', 'end', 'end', 'function c()', 'end'), ['a 1-7', 'a.b 2-4', 'c 8-9']);
  });

  it('各種區塊與名稱裡的 end、do、if 都不影響配對', () => {
    assert.deepStrictEqual(
      lua('function a()', 'repeat local x = 1 until x', 'while true do break end', 'for i = 1, 2 do end', 'if x then y() elseif z then y() else y() end', 'do end', 'local do_, x_end, 結end = 1, 2, 3', 'goto done', '::done::', 'end', 'function b() end'),
      ['a 1-10', 'b 11-11'],
    );
  });

  it('local 變數有 const、close 屬性', () => {
    assert.deepStrictEqual(lua('local a <const> = function()', 'end', 'local _ <close> = function ()', '  b()', 'end', 'local c<const> = 1'), ['a 1-2', '_ 3-5']);
  });

  it('名稱、等號與 function 可以寫在不同行', () => {
    assert.deepStrictEqual(
      lua('a =', '  function()', '  end', 'local b = -- 說明', '  -- 第二行', '  function(x)', 'end', 'local', 'function c', '  (x)', 'end', 'function M . d ()', 'end', 'function M', '  .e', '  :f()', 'end'),
      ['a 1-3', 'b 4-7', 'c 8-11', 'M . d 12-13', 'M.e:f 14-17'],
    );
  });

  it('字串裡用 \\z 換行時，後面的文字仍然是字串', () => {
    const lines = ['function a()', '  local s = "x\\z', '    function b() end', '  end"', '  return s', 'end', 'function c()', '  return "x\\', 'end"', 'end'];
    assert.deepStrictEqual(lua(...lines), ['a 1-6', 'c 7-10']);
    assert.deepStrictEqual(lua(...inCrlf(lines)), ['a 1-6', 'c 7-10']);
  });

  it('第一行的 #! 不是程式', () => {
    assert.deepStrictEqual(lua('#!/usr/bin/env lua if "function', 'function a() if x then', 'return 1 end', '  end'), ['a 2-4']);
    assert.deepStrictEqual(lua('\ufeff#!/opt/do/lua', 'function a() if x then', 'return 1 end', '  end'), ['a 2-4']);
  });

  it('還沒打完 end 時，其他函式的範圍不變', () => {
    assert.deepStrictEqual(lua('function a()', '  if x then', 'end', 'function b()', '  c()', 'end', 'function d()', 'local x = 1', '  return x', 'end'), ['a 1-3', 'b 4-6', 'd 7-10']);
    assert.deepStrictEqual(lua('function a()', '  b(', 'function c()', '  d()', 'end'), ['a 1-2', 'c 3-5']);
    assert.deepStrictEqual(lua('function a()', '  if x then', 'end', 'function b()', 'end', '  c()', 'end'), ['a 1-3', 'b 4-5']);
    assert.deepStrictEqual(lua('function a()', '  x()', 'function b()', 'end', '  c()', 'end'), ['a 1-2', 'b 3-4']);
  });

  it('沒有結尾的字串與註解不影響前面的函式', () => {
    assert.deepStrictEqual(lua('function a()', 'end', 'x = "', 'function b()', 'end', '--[[', 'function c()', 'end'), ['a 1-2', 'b 4-5']);
    assert.deepStrictEqual(lua('function a()', 'end', 'x = [==[', 'function b()', 'end ]]'), ['a 1-2']);
  });
});

describe('Elixir 的函式名稱', () => {
  it('加括號的定義', () => {
    assert.deepStrictEqual(
      elixir('defmodule(A) do', '  def(b(x), do: x)', '  def(c(x)) do', '    x', '  end', '  defn(', '    d(x),', '    do: x', '  )', '  def(e, [do: 1])', '  def(unquote(f), unquote(g))', 'end', 'defmodule(H, do: nil)', 'test("i", %{x: x}) do', 'end'),
      ['A 1-12', 'A.b 2-2', 'A.c 3-5', 'A.d 6-9', 'A.e 10-10', 'A.unquote(f) 11-11', 'H 13-13', 'i 14-15'],
    );
  });

  it('呼叫同名的函式不是定義', () => {
    assert.deepStrictEqual(elixir('defmacro defguard(args, expr) do', '  defguard(args, expr, __CALLER__)', '  defguard(f(a, b), x)', 'end'), ['defguard 1-4']);
    assert.deepStrictEqual(elixir('test("a")', 'test("b", x)', 'describe("c")', 'test("d", x, do: 1)', 'test("e", %{', '  x: 1', '})', 'do', 'end'), ['d 4-4', 'e 5-9']);
  });

  it('動態產生的函式用 unquote 的內容當名稱，不同函式不會合併', () => {
    assert.deepStrictEqual(
      elixir('def unquote(a)(x), do: x', 'def unquote(a)(x, y), do: x', 'def unquote(b)(), do: 1', 'def unquote(:"#{c}?")(x) do', '  x', 'end', 'def unquote(f(g(h(i(j)))))(x), do: x', 'def unquote(', '      k', '    )(x) do', '  x', 'end'),
      ['unquote(a) 1-2', 'unquote(b) 3-3', 'unquote(:"#{c}?") 4-6', 'unquote(f(g(h(i(j))))) 7-7', 'unquote(k) 8-12'],
    );
  });

  it('所有可以自訂的運算子，前後沒有空白也可以', () => {
    const binary = ['+', '-', '*', '/', '**', '++', '--', '+++', '---', '<>', '|>', '<<<', '>>>', '<<~', '~>>', '<~', '~>', '<~>', '<', '>', '<=', '>=', '==', '!=', '===', '!==', '=~', '&&', '&&&', '||', '|||', '^^^', '..', '::', '=', '|'];
    assert.deepStrictEqual(elixirNames(...binary.map((operator) => `def a ${operator} b, do: 1`)), binary);
    assert.deepStrictEqual(elixirNames(...binary.map((operator) => `def a${operator}b, do: 1`)), binary);
    assert.deepStrictEqual(elixirNames('def a and b, do: 1', 'def a or b, do: 1', 'def a in b, do: 1'), ['and', 'or', 'in']);
    const unary = ['@', '!', '^', '&', '~~~', '+', '-'];
    assert.deepStrictEqual(elixirNames(...unary.map((operator) => `defmacro ${operator}a, do: 1`), 'def not a, do: 1'), [...unary, 'not']);
    assert.deepStrictEqual(elixir('defmacro first..last do', '  1', 'end', 'defmacro first..last//step do', '  1', 'end'), ['.. 1-6']);
  });

  it('運算子左邊可以是任何樣式', () => {
    assert.deepStrictEqual(elixirNames('def %{x: x} ++ b, do: 1', 'def %A.B{} <> b, do: 1', 'def {a, b} - c, do: 1', 'def [h | t] -- b, do: 1', 'def (a ++ b) + c, do: 1', 'def (a ~>> b), do: 1', 'def "a" <~> b, do: 1', 'def :a * b, do: 1'), ['++', '<>', '-', '--', '+', '~>>', '<~>', '*']);
  });

  it('不加括號的參數不是運算子', () => {
    assert.deepStrictEqual(elixirNames('def a x, y do', 'end', 'def b <<x>>, do: x', 'def c [x | y], do: x', 'def d %{} = x, do: x', 'def e -1, do: 1', 'def f, do: 1', 'def g when x', 'def h?, do: 1', 'def i!, do: 1', 'def into, do: 1'), ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h?', 'i!', 'into']);
  });

  it('模組名稱由呼叫組成時，取完整的寫法', () => {
    assert.deepStrictEqual(elixirNames('defmodule Module.concat(A, B) do', '  def a, do: 1', 'end', 'defmodule C.unquote(d).E do', 'end', 'defmodule F', '          .G do', 'end'), ['Module.concat(A, B)', 'Module.concat(A, B).a', 'C.unquote(d).E', 'F.G']);
  });

  it('用 __MODULE__ 組成的模組名稱', () => {
    assert.deepStrictEqual(
      elixir('defmodule A do', '  defmodule __MODULE__.B do', '    def c, do: 1', '  end', '  defmodule(__MODULE__.D.E, do: nil)', '  defmodule __MODULE__', '            .F do', '  end', '  defprotocol __MODULE__.G do', '  end', '  defmodule __MODULE__X do', '  end', '  def h, do: __MODULE__.B', 'end'),
      ['A 1-14', 'A.__MODULE__.B 2-4', 'A.__MODULE__.B.c 3-3', 'A.__MODULE__.D.E 5-5', 'A.__MODULE__.F 6-8', 'A.__MODULE__.G 9-10', 'A.h 13-13'],
    );
  });

  it('測試名稱裡有引號、插值或換行', () => {
    assert.deepStrictEqual(
      elixir('test "a \\"b\\" c" do', '  1', 'end', 'test "d #{inspect("e")} f", %{x: x} do', '  x', 'end', 'describe "g', '  h" do', '  test "i"', 'end'),
      ['a \\"b\\" c 1-3', 'd #{inspect("e")} f 4-6', 'g h 7-10', 'g h.i 9-9'],
    );
  });
});

describe('Elixir 的函式範圍', () => {
  it('縮排不整齊時，範圍到配對的 end', () => {
    const lines = ['defmodule A do', 'def b(x) do', 'if x do', '1', 'end', 'end', '  def c(', '    x', '  )', '  do', '      x', '      end', '  def d do', '    fn -> 1 end', '    receive do', '    x -> 1', 'after', '1 -> 2', '  end', '  rescue', '_ -> 1', '  end', 'end'];
    const want = ['A 1-23', 'A.b 2-6', 'A.c 7-12', 'A.d 13-22'];
    assert.deepStrictEqual(elixir(...lines), want);
    assert.deepStrictEqual(elixir(...inCrlf(lines)), want);
  });

  it('模組的內容一部分有縮排、一部分靠左', () => {
    assert.deepStrictEqual(elixir('defmodule A do', '  use B', 'def c(x) do', '  if x do', '  1', 'end', 'end', 'def d, do: 1', 'end', 'def e, do: 1'), ['A 1-9', 'A.c 3-7', 'A.d 8-8', 'e 10-10']);
  });

  it('do: 寫在下一行，或接續好幾行', () => {
    assert.deepStrictEqual(
      elixir('def a(x),', 'do: x', 'def b(x), do: x', '|> c()', '', '|> d()', 'def e(x), do: x && # 說明', '# 說明', '', 'y', 'def f(x), do: g', '.h', 'def i(x),', 'do: j(', ')', 'def k(x), do: fn', '1 -> 2', 'end', 'def l(x), do: <<', '1', '>>', 'def m(x)', 'when x', 'do', 'x', 'end'),
      ['a 1-2', 'b 3-6', 'e 7-10', 'f 11-12', 'i 13-15', 'k 16-18', 'l 19-21', 'm 22-26'],
    );
  });

  it('一行就結束的函式不會接到下一行', () => {
    const bodies = [':+', ':|>', ':..', '..', 'x!', 'x?', '<<1>>', '~r/a/', '~w|a|', '~s<a>', '~r/a/i', '?=', '?,', '-1', '&a/1', '"|>"', 'x.end', '%{end: 1, do: 2, fn: 3}', ':end', '[do: 1]'];
    assert.deepStrictEqual(elixir(...bodies.map((body, i) => `def a${i}(x), do: ${body}`), 'def b do', 'end'), [...bodies.map((_, i) => `a${i} ${i + 1}-${i + 1}`), `b ${bodies.length + 1}-${bodies.length + 2}`]);
  });

  it('沒有內容的宣告只有自己的範圍', () => {
    assert.deepStrictEqual(elixir('defprotocol A do', '  def b(x)', '  def c(x, y \\\\ 1)', '  @doc "d"', '  def e(x)', 'end', 'defguard f(x) when x or', '                  x', 'defdelegate g(x),', '  to: H,', '  as: :i', 'test "pending"'), ['A 1-6', 'A.b 2-2', 'A.c 3-3', 'A.e 5-5', 'f 7-8', 'g 9-11', 'pending 12-12']);
  });

  it('大寫、小寫與沒有配對括號的 sigil', () => {
    assert.deepStrictEqual(
      elixir('def a do', '  assert_same ~S[:\\\\]', 'end', 'def b, do: ~s(a (b)', 'def c do', '  ~S"a#{"', 'end', 'def d do', '  x = a <~ s("', 'def no', '")', 'end', 'def e do', '  ~H"""', '  <a href="do">', '  def no', '  """', 'end', 'def f do', '  x =~~r"do"', 'end', 'def g do', '  ~~~a("do")', 'end'),
      ['a 1-3', 'b 4-4', 'c 5-7', 'd 8-12', 'e 13-18', 'f 19-21', 'g 22-24'],
    );
  });

  it('heredoc 只在行首的三個引號結束', () => {
    assert.deepStrictEqual(elixir('def a do', '  """', '  b """ c', '  def no do', '  \\"""', '  """', 'end', 'def d, do: """', 'def no do', '"""', 'def e do', "  '''", "  #{f(\"'''\")}", "  '''", 'end'), ['a 1-7', 'd 8-10', 'e 11-15']);
  });

  it('插值裡有字元、字串、sigil 與註解', () => {
    assert.deepStrictEqual(elixir('def a, do: "#{?"} #{~s(")} #{"}"} #{%{b: "{"}}"', 'def c do', '  "#{d # }"', '  }"', 'end', 'def e do', 'end'), ['a 1-1', 'c 2-5', 'e 6-7']);
  });

  it('一處多了 end、另一處少了 end，數量剛好相同時，仍然看縮排', () => {
    assert.deepStrictEqual(
      elixir('defmodule A do', '  def a do', '    x', '    end', '    y', '  end', '', '  def b do', '    if z do', '      1', '  end', '', '  def c do', '  end', 'end'),
      ['A 1-15', 'A.a 2-6', 'A.b 8-11', 'A.c 13-14'],
    );
    assert.deepStrictEqual(ranges('lua', 'function a()', '  x()', '  end', '  y()', 'end', '', 'function b()', '  if z then', '    x()', 'end', '', 'function c()', 'end'), ['a 1-5', 'b 7-10', 'c 12-13']);
  });

  it('還沒打完時，其他函式的範圍不變', () => {
    assert.deepStrictEqual(elixir('defmodule A do', '  def b do', '    if x do', '  end', '', '  def c do', '    1', '  end', 'end'), ['A 1-9', 'A.b 2-4', 'A.c 6-8']);
    assert.deepStrictEqual(elixir('def a do', '  if x do', 'end', 'def b do', 'end', '  c()', 'end'), ['a 1-3', 'b 4-5']);
    assert.deepStrictEqual(elixir('def a(x), do:', 'def b do', 'end', 'def c(x,', 'def d do', 'end'), ['a 1-1', 'b 2-3', 'c 4-4', 'd 5-6']);
  });
});

describe('Lua、Elixir 的長內容', function () {
  this.timeout(20_000);

  const slowOnes = (languageId: string, lines: string[]) =>
    lines
      .flatMap((line) => [line.repeat(20_000), `${line}\n`.repeat(20_000)])
      .map((text) => {
        const start = performance.now();
        ranges(languageId, text);
        return { text: text.slice(0, 30), ms: Math.round(performance.now() - start) };
      })
      .filter(({ ms }) => ms > 1500);

  it('大量沒有結尾的區塊、字串與括號不會變慢', () => {
    assert.deepStrictEqual(slowOnes('lua', ['function a()', 'function a(', 'a = function() if x then', 'do end ', 'end ', 'a.', 'a =', 'local ', '"\\z ', '--[[', '[==[']), []);
    assert.deepStrictEqual(slowOnes('elixir', ['def a do', 'def a(', 'def a,', 'def a, do: x |>', 'def unquote(', 'def(a, ', 'fn end ', 'end ', '"#{', '~s(', '"""', 'defmodule A.', 'test "']), []);
  });
});

describe('Lua、Elixir 縮排不整齊與還沒打完的內容', () => {
  it('Lua：function 寫在等號的下一行', () => {
    assert.deepStrictEqual(lua('local M = {', '  a =', '    function()', '      return 1', '    end,', '    b = function()', '      return 2', '    end,', '}', 'function c()', 'end'), ['a 2-5', 'b 6-8', 'c 10-11']);
  });

  it('縮排不整齊但 end 沒有少的檔案，照配對的 end', () => {
    assert.deepStrictEqual(lua('function a()', '  if x then', '    y()', '    end', 'end', '', '  function b()', '  y()', '    z()', 'end', '', 'function c()', 'end'), ['a 1-5', 'b 7-10', 'c 12-13']);
    assert.deepStrictEqual(elixir('defmodule A do', 'def a do', '  x', '  end', '  def b do', '    y', '  end', 'end'), ['A 1-8', 'A.a 2-4', 'A.b 5-7']);
  });

  it('Lua：外層沒有結尾時，有 <const> 的函式不會被吃掉', () => {
    assert.deepStrictEqual(lua('function a()', '  x()', '', 'local b <const> = function()', 'end', 'function c()', 'end'), ['a 1-2', 'b 4-5', 'c 6-7']);
  });

  it('Elixir：do: 後面還沒打完，下一個宣告不會被吃掉', () => {
    assert.deepStrictEqual(
      elixir('def a(x), do:', 'test "b" do', '  assert true', 'end', 'def c(x), do:', 'def(d), do: 2', 'def e(x), do:', '@doc "f"', 'def f, do: 1', 'def g(x), do:', '  @default', 'def h(x), do:', '  test(x)'),
      ['a 1-1', 'b 2-4', 'c 5-5', 'd 6-6', 'e 7-7', 'f 9-9', 'g 10-11', 'h 12-13'],
    );
  });

  it('Elixir：產生器範本裡的 <%= … %> 不是小於運算子', () => {
    assert.deepStrictEqual(
      elixir('def log_in_<%= schema.singular %>(conn) do', '  conn', 'end', 'def log_out_<%= schema.singular %>(conn) do', '  conn', 'end', 'def get_<%%= schema.singular %>!(id), do: id', 'def a < b do', 'end', 'def a <%{b: c} do', 'end'),
      ['log_in_ 1-3', 'log_out_ 4-6', 'get_ 7-7', '< 8-11'],
    );
  });

  it('Elixir：跨行的模組名稱不含註解', () => {
    assert.deepStrictEqual(elixirNames('defmodule A # 說明', '    .B do', '  defmodule __MODULE__ # c', '    .D do', '  end', 'end'), ['A.B', 'A.B.__MODULE__.D']);
  });

  it('外層與函式縮排相同、函式的 end 多縮排時，照配對的 end', () => {
    assert.deepStrictEqual(lua('if cond then', '  local x = 1', 'function foo()', '  return 1', '  end', 'end'), ['foo 3-5']);
    assert.deepStrictEqual(elixir('defmodule A do', '  @x 1', 'def foo do', '  1', '  end', 'end'), ['A 1-6', 'A.foo 3-5']);
  });

  it('Lua：整個檔案的 end 都有配對時，裡面的函式沒有縮排也照配對的 end', () => {
    assert.deepStrictEqual(lua('function a()', '  b("end")', 'local function c(d)', '  return d', 'end', 'end', 'function e()', 'end'), ['a 1-6', 'a.c 3-5', 'e 7-8']);
    assert.deepStrictEqual(lua('M.a = function(d)', '  b()', 'c = function() return 1 end', 'c()', 'end', 'function e()', 'end'), ['M.a 1-5', 'M.a.c 3-3', 'e 6-7']);
    assert.deepStrictEqual(lua('function a()', '  local function b(c)', '  local function d(c)', '  return c', 'end', 'end', 'end', 'function e()', 'end'), ['a 1-7', 'a.b 2-6', 'a.b.d 3-5', 'e 8-9']);
    assert.deepStrictEqual(lua('function a()', '  return 1', 'local function b(c)', '  return c', 'end', 'do', '  do', '  c()', 'end', 'end', 'end'), ['a 1-11', 'a.b 3-5']);
  });

  it('Lua：前一個函式少了 end 時，不會吞掉後面的函式', () => {
    assert.deepStrictEqual(lua('function a()', '  return 1', '', 'function b()', '  return 2', 'end', 'function c()', '  return 3', 'end'), ['a 1-2', 'b 4-6', 'c 7-9']);
    assert.deepStrictEqual(lua('function a()', '  return 1', '', 'function b()', '  return 2', 'end', '', '  return 3', 'end'), ['a 1-2', 'b 4-6']);
  });
});
