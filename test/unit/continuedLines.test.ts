import * as assert from 'assert';
import { DetectedSymbol } from '../../src/detection/types';
import { detect } from './helpers';

const flat = (list: readonly DetectedSymbol[]): DetectedSymbol[] => list.flatMap((s) => [s, ...flat(s.children)]);
const ranges = (languageId: string, ...lines: string[]) => flat(detect(`${lines.join('\n')}\n`, languageId).symbols).map((s) => `${s.path} ${s.startLine + 1}-${s.endLine + 1}`);

describe('靠縮排判斷範圍時，字串與括號裡的內容可以靠最左邊', () => {
  it('多行文字', () => {
    assert.deepStrictEqual(ranges('python', 'class A:', '    def a(self):', '        x = f"""', 'select 1', '""".strip()', '        return x', '    def b(self):', '        pass'), ['A 1-8', 'A.a 2-6', 'A.b 7-8']);
    assert.deepStrictEqual(ranges('gdscript', 'func a():', '\tvar x = """', 'text', '"""', '\treturn x', '', 'func b():', '\tpass'), ['a 1-5', 'b 7-8']);
    assert.deepStrictEqual(ranges('ruby', 'class A', '  def a', '    x = <<TEXT + <<-MORE', 'one', 'TEXT', 'two', '  MORE', '    x', '  end', '  def b', '  end', 'end'), ['A 1-12', 'A.a 2-9', 'A.b 10-11']);
    assert.deepStrictEqual(ranges('elixir', 'def a do', '  x = """', 'text', '"""', '  y = ~s(', 'text', ')', '  x', 'end', 'def b do', 'end'), ['a 1-9', 'b 10-11']);
    assert.deepStrictEqual(ranges('fsharp', 'let a x =', '    let s = """', 'text', '"""', '    s + x', '', 'let b y =', '    y'), ['a 1-5', 'b 7-8']);
    assert.deepStrictEqual(ranges('scala', 'def a =', '  val x = """', 'text', '"""', '  x', '', 'def b =', '  1'), ['a 1-5', 'b 7-8']);
  });

  it('括號與行尾的反斜線', () => {
    assert.deepStrictEqual(ranges('python', 'def a():', '    x = f(', '1,', ')', '    y = 1 + \\', '2', '    return x', '', 'def b():', '    pass'), ['a 1-7', 'b 9-10']);
    assert.deepStrictEqual(ranges('python', 'def a():', '    x = 1 + \\\r', '2\r', '    return x\r', 'def b():\r', '    pass'), ['a 1-4', 'b 5-6']);
    assert.deepStrictEqual(ranges('ruby', 'def a', '  x = %w[', 'one', ']', '  x', 'end', 'def b', 'end'), ['a 1-6', 'b 7-8']);
    assert.deepStrictEqual(ranges('fsharp', 'let a x =', '    let s = [', '1', ']', '    s', '', 'let b y =', '    y'), ['a 1-5', 'b 7-8']);
    assert.deepStrictEqual(ranges('scala', 'object A {', '  def a =', '    f(', '1', ')', '  def b =', '    1', '}'), ['A 1-8', 'A.a 2-5', 'A.b 6-7']);
  });

  it('函式最後是多行文字時，整段文字都算在函式裡', () => {
    assert.deepStrictEqual(ranges('python', 'def a():', '    """說明', '    第二行', '    """', '', 'def b():', '    return """', 'text', '"""', 'x = 1'), ['a 1-4', 'b 6-9']);
    assert.deepStrictEqual(ranges('fsharp', 'let a x = """', 'text', '"""', 'let b y =', '    y'), ['a 1-3', 'b 4-5']);
  });

  it('函式後面的多行註解不算在函式裡', () => {
    assert.deepStrictEqual(ranges('fsharp', 'let a x =', '    x', '(*', '    note', '*)', 'let b y =', '    y'), ['a 1-2', 'b 6-7']);
    assert.deepStrictEqual(ranges('haskell', 'a x = y', '  where y = x', '{-', '  note', '-}', 'b y = y'), ['a 1-2', 'b 6-6']);
    assert.deepStrictEqual(ranges('scala', 'def a =', '  1', '/*', '  note', '*/', 'def b =', '  2'), ['a 1-2', 'b 6-7']);
  });

  it('內容寫在 def 同一行、又延續到下一行', () => {
    assert.deepStrictEqual(ranges('python', 'def a(): return f(1,', '2)', 'def b(): return """', 'text', '"""', 'x = 1'), ['a 1-2', 'b 3-5']);
  });

  it('大量沒有配對的括號不會變慢', () => {
    const start = performance.now();
    detect(`def a():\n    x = ${'('.repeat(200_000)}${'] )'.repeat(100_000)}\n    pass\n`, 'python');
    assert.ok(performance.now() - start < 3000);
  });

  it('括號還沒打完時，不會把後面的函式都包進來', () => {
    assert.deepStrictEqual(ranges('python', 'def a():', '    x = f(', '', 'def b():', '    return (1)', '', 'def c():', '    pass'), ['a 1-2', 'b 4-5', 'c 7-8']);
    assert.deepStrictEqual(ranges('python', 'x = [', '  1,', ']', 'def a():', '    pass', 'y = {', '}', 'def b():', '    pass'), ['a 4-5', 'b 8-9']);
    assert.deepStrictEqual(ranges('ruby', 'def a', '  x = [1', 'end', 'def b', '  2)', 'end'), ['a 1-3', 'b 4-6']);
  });

  it('註解結束後同一行接著下一個函式，或函式前面有註解時，範圍不會混在一起', () => {
    assert.deepStrictEqual(ranges('scala', 'class C {', '    def a =', '        1', '/*', 'note', '*/ def b =', '        2', '}'), ['C 1-8', 'C.a 2-3', 'C.b 6-7']);
    assert.deepStrictEqual(ranges('fsharp', 'module M =', '    let a x =', '        x', '(*', 'note', '*) let b y =', '        y'), ['M 1-7', 'M.a 2-3', 'M.b 6-7']);
    assert.deepStrictEqual(ranges('scala', 'def a =', '  1', '/*', 'note', '*/ def b =', '  2'), ['a 1-2', 'b 5-6']);
    assert.deepStrictEqual(ranges('scala', '/* first */ def a =', '  1', '  2', '/* second */ def b =', '  3'), ['a 1-3', 'b 4-5']);
    assert.deepStrictEqual(ranges('scala', 'def a =', '  f(1, /* one', 'two */ 2)', 'def b =', '  3'), ['a 1-3', 'b 4-5']);
    assert.deepStrictEqual(ranges('haskell', 'a x = y', '{- note -} where y = x', 'b y = y'), ['a 1-2', 'b 3-3']);
  });

  it('Scala 的多行文字從 def 那一行開始', () => {
    assert.deepStrictEqual(ranges('scala', 'def 甲 = """', 'text', '"""', 'def 乙 =', '  1'), ['甲 1-3', '乙 4-5']);
    assert.deepStrictEqual(ranges('scala', 'def 甲 = """', 'text', '""".trim', '  .toUpperCase', 'def 乙 =', '  1'), ['甲 1-4', '乙 5-6']);
  });
});
