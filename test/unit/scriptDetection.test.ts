import * as assert from 'assert';
import { names, ranges } from './helpers';

const sh = (...lines: string[]) => ranges('shellscript', ...lines);

describe('Shell 的函式範圍', () => {
  it('內容有算術運算或陣列下標時，不會吃掉後面的函式', () => {
    assert.deepStrictEqual(sh('a() (( x = 1 ))', 'b() {', '}'), ['a 1-1', 'b 2-3']);
    assert.deepStrictEqual(sh('a() (', '  (( x = (1 + 2) ))', ')', 'b() {', '}'), ['a 1-3', 'b 4-5']);
    assert.deepStrictEqual(sh('a() (', '  arr[(1+2)]=1', '  y=$(( (1) + 2 ))', ')', 'b() {', '}'), ['a 1-4', 'b 5-6']);
    assert.deepStrictEqual(sh('a() for (( i=0; i<10; i++ )); do', '  echo $i', 'done', 'b() {', '}'), ['a 1-3', 'b 4-5']);
  });

  it('case 的分支同一行接另一個 case', () => {
    assert.deepStrictEqual(sh('a() case "$1" in', '  a) case "$2" in', '       (b) if x; then y; fi ;;', '     esac ;;', '  c) echo $(date) if done ;;', 'esac', 'b() {', '}'), ['a 1-6', 'b 7-8']);
  });

  it('大量沒有結尾的展開不會變慢', () => {
    const start = performance.now();
    for (const part of ['$((', '((', '${', '$[', 'a[', '"$((', '$(', '`']) {
      sh('a() {', `  x=${part.repeat(30_000)}`, '}', 'b() {', '}');
    }
    assert.ok(performance.now() - start < 2000, `花了 ${Math.round(performance.now() - start)} 毫秒`);
  }).timeout(20_000);
});

describe('Perl 的除法與位移', () => {
  it('大括號結尾的變數後面是運算子', () => {
    assert.deepStrictEqual(names('perl', 'sub a {', '  my $x = $h{n} << "2";', '}', 'sub b {', '}'), ['a', 'b']);
    for (const operand of ['${$r}', '$h {a}', "$h{\n  'a'\n}", '$h{"}"}', '@{$r}', '$r->{a}{b}', '$#{$r}']) {
      assert.deepStrictEqual(names('perl', 'sub a {', `  my $x = ${operand} / 2; # }`, '}', 'sub b { 1 / 2 }'), ['a', 'b'], operand);
    }
  });

  it('區塊後面的斜線仍然是正規式', () => {
    assert.deepStrictEqual(names('perl', 'sub a {', '  if ($x) { foo(); }', '  /}/ and foo();', '  map { $_ } /{/;', '}', 'sub b {', '}'), ['a', 'b']);
  });
});

describe('F#、Dockerfile 與 Kotlin 的少見寫法', () => {
  it('F# 的 and 前面有屬性', () => {
    assert.deepStrictEqual(
      ranges('fsharp', 'let rec even n = if n = 0 then true else odd (n - 1)', '[<InlineIfLambda>] and odd n = if n = 0 then false else even (n - 1)', 'type A =', '  | B of C', '[<Struct>] and C =', '  | D'),
      ['even 1-1', 'odd 2-2', 'A 3-4', 'C 5-6'],
    );
  });

  it('Dockerfile 在引號外跳脫引號', () => {
    assert.deepStrictEqual(names('dockerfile', 'FROM alpine AS a', 'RUN echo \\"hi <<EOF', 'FROM fake AS bad', 'EOF', 'FROM alpine AS b'), ['a', 'b']);
  });

  it('Kotlin 的 where 條件分成好幾行', () => {
    assert.deepStrictEqual(ranges('kotlin', 'fun <T> a(list: List<T>): List<String>', '  where T : CharSequence,', '        T : Comparable<T> {', '  return x', '}', 'class B<T> : C(),', '    D where T : E,', '            T : F', 'fun g() = 1'), ['a 1-5', 'B 6-8', 'g 9-9']);
  });
});
