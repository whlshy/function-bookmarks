import * as assert from 'assert';
import { names, ranges } from './helpers';

const ruby = (...lines: string[]) => ranges('ruby', ...lines);
const rubyNames = (...lines: string[]) => names('ruby', ...lines);

describe('Ruby 的方法名稱與範圍', () => {
  it('方法裡有 rescue、else、ensure 時，範圍到最後的 end', () => {
    assert.deepStrictEqual(
      ruby('class A', '  def save', '    a', '  rescue => @@e', '    b', '  else', '    c', '  ensure', '    d', '  end', '', '  def load', '    a', '  ensure', '    b', '  end', 'end'),
      ['A 1-17', 'A.save 2-10', 'A.load 12-16'],
    );
  });

  it('還沒打完 end 時，不會吃掉下一個方法', () => {
    assert.deepStrictEqual(ruby('def a', '  x', 'def b', '  y', 'end'), ['a 1-2', 'b 3-5']);
  });

  it('運算子、中括號與反引號也是方法名稱', () => {
    const operators = ['[]', '[]=', '+', '-', '*', '/', '%', '**', '==', '===', '!=', '=~', '!~', '<=>', '<', '<=', '>', '>=', '<<', '>>', '&', '|', '^', '~', '!', '+@', '-@', '`'];
    assert.deepStrictEqual(
      rubyNames('class A', ...operators.flatMap((name) => [`  def ${name}(other)`, '    1', '  end']), 'end'),
      ['A', ...operators.map((name) => `A.${name}`)],
    );
    assert.deepStrictEqual(ruby('class ::A', 'end', 'module m::B; end', 'def self::log(x)', 'end', 'def (a = b(1)).c', 'end', 'def ╯°□°(x)', 'end', 'def a🙂; end', 'def self. b', 'end'), ['::A 1-2', 'm::B 3-3', 'self::log 4-5', '(a = b(1)).c 6-7', '╯°□° 8-9', 'a🙂 10-10', 'self. b 11-12']);
    assert.deepStrictEqual(rubyNames('def NullLog.<<(arg)', 'end', 'def self./(other)', 'end', 'def fmt.%(x) x end', 'def b', 'end'), ['NullLog.<<', 'self./', 'fmt.%', 'b']);
  });

  it('定義在其他物件上的方法', () => {
    assert.deepStrictEqual(
      ruby('def HTTP.start(a)', 'end', 'def obj.to_str; "a"; end', 'def @post.errors', 'end', 'def $stdout.write(x)', 'end', 'def (a.b).c', 'end'),
      ['HTTP.start 1-2', 'obj.to_str 3-3', '@post.errors 4-5', '$stdout.write 6-7', '(a.b).c 8-9'],
    );
  });

  it('def 前面可以有任何修飾方法', () => {
    assert.deepStrictEqual(ruby('class A', '  private_class_method def self.a(x)', '    x', '  end', '  public ruby2_keywords def b(*c)', '  end', 'end'), ['A 1-7', 'A.self.a 2-4', 'A.b 5-6']);
  });

  it('不用 end 的方法可以接到下一行', () => {
    assert.deepStrictEqual(ruby('def a(x) = x', 'def b =', '  1', 'def c(x = f(1)) = x', '  .to_s', 'def d', 'end'), ['a 1-1', 'b 2-3', 'c 4-5', 'd 6-7']);
  });
});

describe('Ruby 的 end 用關鍵字配對', () => {
  it('private 靠左或內容沒有縮排時，類別範圍到自己的 end', () => {
    assert.deepStrictEqual(ruby('class A', '  def a', '  end', '', 'private', '  def b', '  end', 'end', 'class B', '  X = [', '1, 2', '  ]', 'Y = 1', 'def c', 'end', 'end', 'def d', 'end'), ['A 1-8', 'A.a 2-3', 'A.b 6-7', 'B 9-16', 'B.c 14-15', 'd 17-18']);
  });

  it('寫在後面的 if、unless、while、until、rescue 不算開頭', () => {
    const lines = ['return if x', 'x = 1 unless y', 'x += 1 while y', 'raise "a" if x', "a('b') if x", 'a[1] if x', 'a { } if x', 'm =~ /x/ if x', 'raise <<~T if x', 'text', 'T', 'raise $! if x', 'y == ?a if x', 'z %w[a] if x', 'a.b? if x', 'b :+ if x', 'begin', '1', 'end while x', 'break if x', 'a \\', 'if x', '@a if x', '1 if x', 'yield if x', 'x rescue nil'];
    assert.deepStrictEqual(ruby('class A', 'def a', ...lines, 'end', 'def b', 'end', 'end', 'def c', 'end'), [`A 1-${lines.length + 6}`, `A.a 2-${lines.length + 3}`, `A.b ${lines.length + 4}-${lines.length + 5}`, `c ${lines.length + 7}-${lines.length + 8}`]);
  });

  it('寫在前面、等號後面或括號裡的要算開頭', () => {
    const lines = ['if x then 1 end', 'x = if y', '1', 'end', 'a(if x then 1 end)', 'x && if y then 1 end', 'x = [case y when 1 then 2 end]', 'while x do', 'end', 'until x', 'end', 'for a in b do', 'end', 'while x &&', 'y do', 'end', 'a do |b| if b', 'end', 'end', 'x = -> do', 'end', 'if x', 'else if y', 'end', 'end', 'a.each { |b| if b then 1 end }', 'begin', 'rescue', 'end', 'class << self', 'end', 'x = Class.new do', 'end'];
    assert.deepStrictEqual(ruby('class A', 'def a', ...lines, 'end', 'def b', 'end', 'end', 'def c', 'end'), [`A 1-${lines.length + 6}`, `A.a 2-${lines.length + 3}`, `A.b ${lines.length + 4}-${lines.length + 5}`, `c ${lines.length + 7}-${lines.length + 8}`]);
  });

  it('名稱、符號與標籤剛好是關鍵字', () => {
    const lines = ['x.end', 'x.begin + x.class', '{ if: 1, end: 2, do: 3 }', '[:if, :end, :def]', 'x&.if', '@end = $end', 'a.if 1', 'x(class: 1)', 'if? && end!'];
    assert.deepStrictEqual(ruby('class A', 'def a', ...lines, 'end', 'def end', 'end', 'def self.if(x)', 'end', 'def class = 1', 'def b', 'end', 'end', 'def c', 'end'), [`A 1-${lines.length + 11}`, `A.a 2-${lines.length + 3}`, `A.end ${lines.length + 4}-${lines.length + 5}`, `A.self.if ${lines.length + 6}-${lines.length + 7}`, `A.class ${lines.length + 8}-${lines.length + 8}`, `A.b ${lines.length + 9}-${lines.length + 10}`, `c ${lines.length + 12}-${lines.length + 13}`]);
  });

  it('參數的預設值裡有另一個方法', () => {
    assert.deepStrictEqual(ruby('def a(x = (def b; end))', '  def c; end', 'end', 'def d', 'end'), ['a 1-3', 'a.c 2-2', 'd 4-5']);
  });

  it('程式打到一半、少了或多了 end 時，改看縮排', () => {
    assert.deepStrictEqual(ruby('class A', '  def a', '    if x', '  end', '', '  def b', '  end', 'end', 'def c', 'end'), ['A 1-8', 'A.a 2-4', 'A.b 6-7', 'c 9-10']);
    assert.deepStrictEqual(ruby('class A', '  def a', '    end', '  end', '', '  def b', '  end', 'end', 'def c', 'end'), ['A 1-8', 'A.a 2-4', 'A.b 6-7', 'c 9-10']);
    assert.deepStrictEqual(ruby('class A', '  def a', '    x', '', '  def b', '  end', 'end'), ['A 1-7', 'A.a 2-3', 'A.b 5-6']);
    assert.deepStrictEqual(ruby('def a', '  if x', 'end', 'def b', 'end', '  c', 'end'), ['a 1-3', 'b 4-5']);
  });

  it('一處多了 end、另一處少了 end，數量剛好相同時，仍然看縮排', () => {
    const extra = ['  def a', '    x', '    end', '    y', '  end', ''];
    const missing = ['  def b', '    if z', '      1', '  end', ''];
    const unclosed = ['  def c', '    x', ''];
    assert.deepStrictEqual(ruby('class A', ...extra, ...missing, '  def d', '  end', 'end'), ['A 1-15', 'A.a 2-6', 'A.b 8-11', 'A.d 13-14']);
    assert.deepStrictEqual(ruby('class A', ...missing, ...extra, '  def d', '  end', 'end', 'def e', 'end'), ['A 1-15', 'A.b 2-5', 'A.a 7-11', 'A.d 13-14', 'e 16-17']);
    assert.deepStrictEqual(ruby('module B', 'class A', ...unclosed, ...extra, '  def d', '  end', 'end', 'end'), ['B 1-15', 'B.A 2-14', 'B.A.c 3-4', 'B.A.a 6-10', 'B.A.d 12-13']);
  });

  it('縮排不整齊但沒有少 end 時，照配對的 end', () => {
    assert.deepStrictEqual(ruby('class A', '  def a', '    x', '    end', '', '  def b', '    if x', '  1', ' end', 'end', '  def c', '  end', 'end'), ['A 1-13', 'A.a 2-4', 'A.b 6-10', 'A.c 11-12']);
    assert.deepStrictEqual(ruby('class A', 'def a', '  x', '  end', 'def b', '  end', 'end'), ['A 1-7', 'A.a 2-4', 'A.b 5-6']);
  });

  it('大量縮排對不上的 end 不會變慢', () => {
    const start = performance.now();
    for (const [open, end] of [['  def a\n', '    end '], ['  def a\n', '    end\n'], ['  def a\n', 'end\n'], ['  class A\n', '    end ']]) {
      ruby(`${open.repeat(20_000)}${end.repeat(20_000)}${'\n'.repeat(20_000)}x`);
    }
    assert.ok(performance.now() - start < 8000, `花了 ${Math.round(performance.now() - start)} 毫秒`);
  }).timeout(20_000);

  it('大量沒有結尾的方法與文字不會變慢', () => {
    const start = performance.now();
    for (const line of ['def a', 'def a(', 'if x', 'x = if', 'x /a', '(/#{', 'a "#{', '%w(', 'end', 'def a = 1', 'while a &&']) {
      ruby(`${line}\n`.repeat(20_000));
      ruby(line.repeat(20_000));
    }
    assert.ok(performance.now() - start < 8000, `花了 ${Math.round(performance.now() - start)} 毫秒`);
  }).timeout(20_000);
});

describe('Ruby 的文字與正規式內容不會被當成程式', () => {
  const inside = (literal: string) => rubyNames('def a', `  x = ${literal}`, 'end', 'def b', 'end');

  it('正規式裡的引號與井字號', () => {
    for (const literal of ['/"/', "/'/ =~ y", 's.gsub(/"/, 1)', 's[/#/]', 's.sub /"/, 1', 'y && /[`"]/', '[/"/, /\'/]', '/\\/"/', '/a#{y("}")}"/']) {
      assert.deepStrictEqual(inside(literal), ['a', 'b'], literal);
    }
    assert.deepStrictEqual(rubyNames('def a', '  case x', '  when /"/ then 1', '  end', '  return /"/ if /\'/', '  foo(/', '    "  # 說明', '  /x)', 'end', 'def b', 'end'), ['a', 'b']);
  });

  it('除法不是正規式', () => {
    for (const literal of ['a / 2 + "/".size', '(1) / b("/")', 'a.b / c / "x"', '@a /2 + b("/")', 'h[1] /2 + b("/")', 'x.y/2 + b("/")', 'a /= 2 if b("/")', '"" / b("/")']) {
      assert.deepStrictEqual(inside(literal), ['a', 'b'], literal);
    }
    assert.deepStrictEqual(rubyNames('def a(width)', '  width /2', '  "', '  /', '  "', 'end', 'def b', 'end'), ['a', 'b']);
  });

  it('百分號開頭的文字', () => {
    for (const literal of ['%w[" \']', '%q{it\'s}', '%Q(say "#{y(")")}" ")', '%r{"[^/]}i', '%(")', '%|"|', '%i[a\' b]', '%x<ls ">', '%q(a (b") c)', 'y %w["]', 'y % "%w["']) {
      assert.deepStrictEqual(inside(literal), ['a', 'b'], literal);
    }
    assert.deepStrictEqual(rubyNames('def a', '  assert_equal %q{', 'def fake', 'end', '  }, %q{', 'class Fake', 'end', '  }', '  5 %w', 'end', 'def b', 'end'), ['a', 'b']);
  });

  it('單一字元、特殊變數與符號', () => {
    for (const literal of ['?"', "[?', ?#]", '$"', "$'", '$/ + "a"', ':/', '[:%, :`, :"a b"]', 'y == ?" ? 1 : 2', 'y.empty? ? "a" : \'b\'', '?\\"', 'y.%(2) + z./(3)']) {
      assert.deepStrictEqual(inside(literal), ['a', 'b'], literal);
    }
  });

  it('文字裡的插值可以再有引號', () => {
    for (const literal of ['"#{h["a"]}"', '"#{h[\'}\']} \'"', '"#{y("#{z("}")}")}"', '`echo #{h["`"]}`', '"#{y.map { |z| "}" }}"', '"\\#{"', "'#{'"]) {
      assert.deepStrictEqual(inside(literal), ['a', 'b'], literal);
    }
  });

  it('多行文字的開頭寫在插值裡', () => {
    assert.deepStrictEqual(ruby('def a', '  run("#{<<~"begin;"}\\n#{<<~\'end;\'}")', '  begin;', '    def fake', '    end', '  end;', 'end', 'def b', 'end'), ['a 1-7', 'b 8-9']);
  });

  it('__END__ 之後不是程式', () => {
    assert.deepStrictEqual(rubyNames('def a', 'end', '__END__', 'def fake', 'end'), ['a']);
    assert.deepStrictEqual(rubyNames('def a', '  x = "', '__END__', '"', 'end', 'def b', 'end'), ['a', 'b']);
  });

  it('前面的作用範圍有同名變數時，不影響後面的多行文字', () => {
    assert.deepStrictEqual(ruby('foo = 1', 'private def a', '  puts foo <<EOF', '  def fake', '  end', 'EOF', 'end'), ['a 2-7']);
    assert.deepStrictEqual(ruby('it "a" do', '  script = 1', 'end', 'it "b" do', '  script <<-RUBY, a: "b"', '    def fake', '    end', '  RUBY', 'end', 'def a', 'end'), ['a 10-11']);
    assert.deepStrictEqual(ruby('def a', '  foo = "', '  def fake', '"', '  foo <<EOF', 'end', 'def b', 'end', 'EOF'), ['a 1-6', 'b 7-8']);
  });
});

describe('Elixir 的函式範圍', () => {
  it('函式裡有 rescue、catch、after、else 時，範圍到最後的 end', () => {
    assert.deepStrictEqual(
      ranges('elixir', 'defmodule A do', '  def a(x) do', '    x', '  rescue', '    e -> e', '  catch', '    f -> f', '  else', '    g -> g', '  after', '    h()', '  end', '', '  def b do', '  end', 'end'),
      ['A 1-16', 'A.a 2-12', 'A.b 14-15'],
    );
  });
});

describe('Ruby 縮排不整齊、沒有 end 的方法與跨行文字', () => {
  it('縮排不整齊但 end 沒有少的檔案，照配對的 end', () => {
    assert.deepStrictEqual(ruby('class A', 'def a', '  x', '  end', '  def b', '    y', '  end', 'end'), ['A 1-8', 'A.a 2-4', 'A.b 5-7']);
    assert.deepStrictEqual(ruby('def a', '  if x', '    y', '    end', 'end', '', '  def b', '  y', '    z', 'end', '', 'def c', 'end'), ['a 1-5', 'b 7-10', 'c 12-13']);
    assert.deepStrictEqual(ruby('def a', '  x', '  end', '  y', '  def b', '  end'), ['a 1-3', 'b 5-6']);
  });

  it('沒有 end 的方法，內容是跨行的區塊；括號前面有空白', () => {
    assert.deepStrictEqual(
      ruby('class A', '  def a = items.map do |x|', '    x + 1', '  end', '', '  def b = if x', '    1', '  else', '    2', '  end', '    .c', '', '  def d (x) = x + 1', '', '  def e', '  x = 1', '    end', '', '  def f', '  end', 'end'),
      ['A 1-21', 'A.a 2-4', 'A.b 6-11', 'A.d 13-13', 'A.e 15-17', 'A.f 19-20'],
    );
  });

  it('插值裡有多行文字；不加括號的跨行正規式；反引號的百分號文字', () => {
    assert.deepStrictEqual(ruby('def a', '  s = "#{', '    <<~TXT', '      }', '    TXT', '  }"', 'end', 'def b', 'end'), ['a 1-7', 'b 8-9']);
    assert.deepStrictEqual(ruby('def a', '  assert_match /foo', '    "unclosed', '  /x, str', 'end', 'def b', 'end'), ['a 1-5', 'b 6-7']);
    assert.deepStrictEqual(ruby('def a(foo)', '  x = foo /2', '  "/"', 'end', 'def b', 'end'), ['a 1-4', 'b 5-6']);
    assert.deepStrictEqual(ruby('def a', '  x = %q`"{`', 'end', 'def b', 'end'), ['a 1-3', 'b 4-5']);
  });

  it('產生器範本裡的 <%= … %> 不影響其他方法', () => {
    assert.deepStrictEqual(
      ruby('class OrdersController', '  def <%= action %>', '    render', '  end', '  def show_<%= name %>(id)', '    id', '  end', '  <%- if api? -%>', '  def plain', '  end', '  <%- end -%>', '  def <(other)', '    a <b', '  end', '  def e # <%# x %> "', '  end', 'end'),
      ['OrdersController 1-17', 'OrdersController.show_ 5-7', 'OrdersController.plain 9-10', 'OrdersController.< 12-14', 'OrdersController.e 15-16'],
    );
  });

  it('範本標記跨行，或寫成 {% … %} 時，不影響後面的方法', () => {
    assert.deepStrictEqual(ruby('class A', '  <%= render(', '    "x") %>', '  def a', '    x = 1', '  end', 'end'), ['A 1-7', 'A.a 4-6']);
    assert.deepStrictEqual(ruby('class {% if a %} < Array', '  def a', '    { b: 1 }', '  end', 'end', 'def b', 'end'), ['a 2-4', 'b 6-7']);
  });

  it('多行文字還沒打結尾標記時，後面的方法照樣列出', () => {
    assert.deepStrictEqual(rubyNames('def a', '  sql = <<~SQL', 'end', 'def b', 'end'), ['a', 'b']);
  });

  it('正規式的插值裡有多行文字', () => {
    assert.deepStrictEqual(ruby('def foo', '  match /#{<<~EOF}', '    a/b "', '  EOF', '  /x', 'end', 'def bar', '  1', 'end'), ['foo 1-6', 'bar 7-9']);
    assert.deepStrictEqual(ruby('def foo', '  x = "#{<<~A} b', '    "c"', '  A', '  "', 'end', 'def bar', 'end'), ['foo 1-6', 'bar 7-8']);
  });

  it('沒有 end 的方法接了好幾段區塊，或參數跨行', () => {
    assert.deepStrictEqual(ruby('def foo(xs) = xs.select do |x|', '  x > 0', 'end.map do |x|', '  x * 2', 'end', 'def bar', 'end'), ['foo 1-5', 'bar 6-7']);
    assert.deepStrictEqual(ruby('def foo(', '  x', ') = if x', '  1', 'else', '  2', 'end', 'def bar(', '  x', ') = x', 'def baz', 'end'), ['foo 1-7', 'bar 8-10', 'baz 11-12']);
  });

  it('類別與方法縮排相同、方法的 end 多縮排時，照配對的 end', () => {
    assert.deepStrictEqual(ruby('class A', '  X = 1', 'def foo', '  1', '  end', 'end'), ['A 1-6', 'A.foo 3-5']);
  });

  it('一行很長時不會變慢', () => {
    const start = performance.now();
    for (const long of ['a'.repeat(3000), 'a.b'.repeat(1000), 'a = '.repeat(700)]) {
      ruby(`${long} do |x|`, '  y = 1', 'def foo', '  1', '  end', 'end');
      names('lua', `${long} = function()`, '  y = 1', 'function foo()', '  return 1', '  end', 'end');
    }
    assert.ok(performance.now() - start < 1000, `花了 ${Math.round(performance.now() - start)} 毫秒`);
  });

  it('斜線是除法時，前後的多行文字與其他方法不受影響', () => {
    assert.deepStrictEqual(ruby('def foo', '  f(<<~A, total /2)', '    "unclosed', '  A', 'end', 'def bar', '  y = 1 /2', 'end'), ['foo 1-5', 'bar 6-8']);
    assert.deepStrictEqual(ruby('def foo', '  x = total /2', 'end', 'def real_method', '  1', 'end', 'y = "#{<<~EOF}" /1', 'EOF'), ['foo 1-3', 'real_method 4-6']);
    assert.deepStrictEqual(ruby('def foo', '  x = total /2 # #{ "', 'end', 'def bar', '  z = "end"', 'end', 'def baz', '  y /1', 'end'), ['foo 1-3', 'bar 4-6', 'baz 7-9']);
  });

  it('範本的控制標籤不是值，後面的 if 是新的區塊', () => {
    for (const tag of ['<%- if api? -%>', '<% if api? %>', '<%# 說明 %>']) {
      assert.deepStrictEqual(ruby('class A', `  def foo; ${tag} if x; 1; end`, '    y = 2', '  end', '  def bar', '  end', 'end'), ['A 1-7', 'A.foo 2-4', 'A.bar 5-6'], tag);
    }
    assert.deepStrictEqual(ruby('def foo', '  <%= name %> if x', 'end', 'def bar', 'end'), ['foo 1-3', 'bar 4-5']);
  });

  it('正規式還沒打完時，後面的方法照樣列出', () => {
    assert.deepStrictEqual(ruby('def a', '  x = /', 'end', 'def b', '  "x/y"', 'end'), ['a 1-3', 'b 4-6']);
    assert.deepStrictEqual(ruby('def a', '  x = /', '    "[a-z] {', '  /xi.match(y)', 'end', 'def b', 'end'), ['a 1-5', 'b 6-7']);
  });

  it('跨行正規式的結尾直接接註解或運算子', () => {
    for (const after of ['# 說明', '=~ s', '=~s', '&.match(s)', '==y', '? 1 : 2', '&&y', '|| y', '.x', '']) {
      assert.deepStrictEqual(ruby('def foo', '  re = /', '    def fake', '    end', `  /x${after}`, 'end', 'def bar', 'end'), ['foo 1-6', 'bar 7-8'], after);
    }
  });

  it('除法後面的方法有同名變數時，不影響前面的百分號正規式', () => {
    assert.deepStrictEqual(ruby('class A', '  def foo', '    x = total /2', '    bar %r{', '      def fake', '      end', '    }', '  end', '  def other', '    bar = 1', '    "#{z /1}"', '  end', 'end'), ['A 1-13', 'A.foo 2-8', 'A.other 9-12']);
  });
});
