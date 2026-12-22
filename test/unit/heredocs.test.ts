import * as assert from 'assert';
import { DetectedSymbol } from '../../src/detection/types';
import { detect } from './helpers';

const flat = (list: readonly DetectedSymbol[]): DetectedSymbol[] => list.flatMap((s) => [s, ...flat(s.children)]);
const ranges = (languageId: string, ...lines: string[]) => flat(detect(`${lines.join('\n')}\n`, languageId).symbols).map((s) => `${s.path} ${s.startLine + 1}-${s.endLine + 1}`);
const names = (languageId: string, ...lines: string[]) => flat(detect(`${lines.join('\n')}\n`, languageId).symbols).map((s) => s.path);

describe('多行文字（heredoc）', () => {
  it('同一行開兩段時，每一段的內容都不會被當成程式', () => {
    assert.deepStrictEqual(ranges('ruby', 'def a', '  x = <<EOF + <<EOF', '  def fake1', '  end', 'EOF', '  def fake2', '  end', 'EOF', 'end', 'def b', 'end'), ['a 1-9', 'b 10-11']);
    assert.deepStrictEqual(ranges('shellscript', 'a() {', '  cat <<EOF; cat <<EOF', 'fake1() {', '}', 'EOF', 'fake2() {', '}', 'EOF', '}', 'b() {', '}'), ['a 1-9', 'b 10-11']);
    assert.deepStrictEqual(names('perl', 'sub a {', '  print <<A, <<A;', 'sub fake1 {}', 'A', 'sub fake2 {}', 'A', '}', 'sub b {}'), ['a', 'b']);
  });

  it('結尾標記那一行不會被當成程式', () => {
    assert.deepStrictEqual(names('ruby', 'def 甲', "  x = <<~'def 假'", '    body', '  def 假', '  1', 'end', 'def 乙', 'end'), ['甲', '乙']);
    assert.deepStrictEqual(names('ruby', 'def 甲', "  x = <<~'\"'", '    body', '  "', '  1', 'end', 'def 乙', 'end'), ['甲', '乙']);
    assert.deepStrictEqual(names('shellscript', 'a() {', "  cat <<'b() {'", 'text', 'b() {', '}', 'c() {', '}'), ['a', 'c']);
  });

  it('沒有減號或波浪號時，結尾標記前面有縮排就不算結束', () => {
    assert.deepStrictEqual(names('ruby', 'def a', '  x = <<EOF', '  EOF', '  def fake', '  end', 'EOF', 'end', 'def b', 'end'), ['a', 'b']);
    assert.deepStrictEqual(names('shellscript', 'a() {', '  cat <<EOF', '  EOF', 'fake() {', '}', 'EOF', '}', 'b() {', '}'), ['a', 'b']);
    assert.deepStrictEqual(names('shellscript', 'a() {', '  cat <<-EOF', '  EOF', 'fake() {', '}', '\tEOF', '}', 'b() {', '}'), ['a', 'b']);
  });

  it('Ruby 的附加與位移運算，後面剛好有同名的一行也不會吃掉程式', () => {
    assert.deepStrictEqual(names('ruby', 'list <<"item"', 'def a', '  1', 'end', 'def b', '  item', 'end'), ['a', 'b']);
    assert.deepStrictEqual(names('ruby', 'def a', '  x<<計算', '  1', 'end', 'def b', '計算', 'end'), ['a', 'b']);
    assert.deepStrictEqual(names('ruby', 'def a(list)', '  list <<"item"', 'end', 'def b', 'item', 'end'), ['a', 'b']);
    assert.deepStrictEqual(names('ruby', 'def a', '  total, list = 0, []', '  list <<ITEM', 'end', 'def b', 'ITEM', 'end'), ['a', 'b']);
    assert.deepStrictEqual(names('ruby', 'def a', '  @list <<ITEM', '  f(1) <<ITEM', '  [1] <<ITEM', '  2 <<ITEM', 'end', 'def b', 'ITEM', 'end'), ['a', 'b']);
    assert.deepStrictEqual(names('ruby', 'def a', '  x = 1', '  y = x <<-SIZE', 'end', 'def b', 'end'), ['a', 'b']);
    assert.deepStrictEqual(names('ruby', 'class A', '  class <<甲', '    def a', '    end', '  end', 'end', '甲', 'def b', 'end'), ['A', 'A.a', 'b']);
  });

  it('Ruby 的多行文字可以接在方法、運算子與關鍵字後面，標記也可以是小寫', () => {
    assert.deepStrictEqual(names('ruby', 'def a', '  puts <<eof', '  def fake', '  end', 'eof', 'end', 'def b', 'end'), ['a', 'b']);
    assert.deepStrictEqual(names('ruby', 'def a', '  return <<EOF if x', '  def fake', '  end', 'EOF', 'end', 'def b', 'end'), ['a', 'b']);
    assert.deepStrictEqual(names('ruby', 'def a', '  db.run <<-SQL, [<<~MORE]', '  def fake', '  end', '  SQL', '  def fake2', '  end', '  MORE', 'end', 'def b', 'end'), ['a', 'b']);
  });

  it('Shell 的參數剛好是 let 時，後面的多行文字照樣遮住', () => {
    assert.deepStrictEqual(names('shellscript', 'a() {', '  grep let <<EOF', 'fake() {', '}', 'EOF', '}', 'b() {', '}'), ['a', 'b']);
  });

  it('Shell 的算術運算裡的位移不是多行文字', () => {
    assert.deepStrictEqual(names('shellscript', '甲() {', '  x=$[a[0]<<n]', '}', '乙() {', '  echo hi', '}'), ['甲', '乙']);
    assert.deepStrictEqual(names('shellscript', '甲() {', '  ((', '    x = 1<<n', '  ))', '}', '乙() {', '  echo hi', '}'), ['甲', '乙']);
    assert.deepStrictEqual(names('shellscript', 'a() {', '  x=$(( (1<<n) + (2<<m) ))', '  y[1<<n]=${z[2<<m]}', '  (( x <<=1 ))', '}', 'b() {', '}'), ['a', 'b']);
    assert.deepStrictEqual(names('shellscript', 'a() {', '  ( (cat <<EOF', 'fake() {', '}', 'EOF', '  ) )', '  x=$(cat <<EOF', 'fake() {', '}', 'EOF', '  )', '}', 'b() {', '}'), ['a', 'b']);
  });

  it('Shell 的三個小於符號是單行文字；標記可以加反斜線、點或空白', () => {
    assert.deepStrictEqual(names('shellscript', 'a() {', '  tr a b <<<hello', '  read x <<<"hello"', '}', 'b() {', '}'), ['a', 'b']);
    assert.deepStrictEqual(names('shellscript', 'a() {', '  cat <<\\EOF', 'fake() {', '}', 'EOF', "  cat <<-'END OF TEXT'", 'fake() {', '}', '\tEND OF TEXT', '  cat <<end.txt', 'fake() {', '}', 'end.txt', '}', 'b() {', '}'), ['a', 'b']);
  });

  it('雙引號裡用 $( ) 包住的多行文字，內容有單獨的引號也不影響後面', () => {
    assert.deepStrictEqual(names('shellscript', 'a() {', '  x="$(cat <<EOF', `it's "one`, 'EOF', '  )"', '}', 'b() {', '}'), ['a', 'b']);
    assert.deepStrictEqual(names('shellscript', 'a() {', '  x="$(echo "it\'s")" # ok', '  y="$(', '  z="$((1 + 2))"', '}', 'b() {', '}').slice(0, 1), ['a']);
  });

  it('Perl 的位移運算不是多行文字；print 檔案代號後面的才是', () => {
    assert.deepStrictEqual(names('perl', 'sub 甲 {', '  my $x = $總額 <<計算;', '}', 'sub 乙 {}'), ['甲', '乙']);
    assert.deepStrictEqual(names('perl', 'sub a {', '  my $x = $foo <<BITS;', '  $x = $h{n} <<BITS;', '}', 'sub b {}'), ['a', 'b']);
    assert.deepStrictEqual(names('perl', 'sub a {', '  print $fh <<EOF;', 'sub fake1 {}', 'EOF', '  print {$fh} <<EOF;', 'sub fake2 {}', 'EOF', '  printf STDERR <<EOF;', 'sub fake3 {}', 'EOF', '}', 'sub b {}'), ['a', 'b']);
  });

  it('註解區塊的結尾要是完整的字', () => {
    assert.deepStrictEqual(names('ruby', '=begin', 'def 假1', 'end', '=end中文', 'def 假2', 'end', '=end', 'def 真', 'end'), ['真']);
    assert.deepStrictEqual(names('ruby', 'x = 1', '=beginning', 'def a', 'end'), ['a']);
    assert.deepStrictEqual(names('perl', '=pod', 'sub 假1 {}', '=cut中文', 'sub 假2 {}', '=cut', 'sub 真 {}'), ['真']);
  });

  it('大量的附加與位移運算不會變慢', () => {
    const start = performance.now();
    for (const line of ['  list <<"item"', '  a<<BITS', '  a <<計算', '  f.add <<ITEM']) {
      detect(`def top\n${`${line}\n`.repeat(20_000)}end\n`, 'ruby');
      detect(`sub top {\n${`${line};\n`.repeat(20_000)}}\n`, 'perl');
      detect(`top() {\n${`  x=$((1<<n)); ((y<<2)); z="$(a\n`.repeat(20_000)}}\n`, 'shellscript');
    }
    assert.ok(performance.now() - start < 8000, `花了 ${Math.round(performance.now() - start)} 毫秒`);
  });
});
