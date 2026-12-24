import * as assert from 'assert';
import { ranges } from './helpers';

const java = (...lines: string[]) => ranges('java', ...lines);

describe('Java 的方法寫法', () => {
  it('名稱裡有錢字號', () => {
    assert.deepStrictEqual(java('class A$$B extends C$D {', '  A$$B() {', '  }', '  void set$1(E$F x) {', '  }', '  $G $h() {', '  }', '}'), ['A$$B 1-8', 'A$$B.A$$B 2-3', 'A$$B.set$1 4-5', 'A$$B.$h 6-7']);
  });

  it('回傳型別是巢狀型別、陣列有註記，或獨立一行', () => {
    assert.deepStrictEqual(
      java('class A {', '  Mall<? extends B>.Shop<C> d() {', '  }', '  public char @Nullable [] e() {', '  }', '  java.lang.@Nullable String f() {', '  }', '  public static <T extends G<T>>', '      H<T, I>', '      j(int x) {', '  }', '  public static final Descriptor', '      getDescriptor() {', '  }', '  @Override', '  public', '  int k()', '  {', '  }', '  Map<String,', '      List<L>> m() throws N {', '  }', '}'),
      ['A 1-23', 'A.d 2-3', 'A.e 4-5', 'A.f 6-7', 'A.j 9-11', 'A.getDescriptor 12-14', 'A.k 17-19', 'A.m 20-22'],
    );
  });

  it('註記有巢狀括號，或名稱、括號寫在下一行', () => {
    assert.deepStrictEqual(
      java('class', '    A<T> {', '  @B(c = @D("x"), e = F.G) void h() {', '  }', '  public A', '      (int x) {', '  }', '  void i', '      (@J(1) int x) {', '  }', '}', '@K(l = @M(1)) public class N {', '}', 'record O(int x) {', '  public O', '  {', '  }', '}'),
      ['A 1-11', 'A.h 3-4', 'A.A 5-7', 'A.i 8-10', 'N 12-13', 'O 14-18', 'O.O 15-17'],
    );
  });

  it('呼叫與沒有內容的宣告不是方法', () => {
    assert.deepStrictEqual(java('abstract class A {', '  B b =', '      c(1);', '  D d = new D() {', '    void e() {', '    }', '  };', '  abstract F<G>', '      h();', '  static {', '    i(j);', '    if (k)', '      l(m);', '  }', '  void n() {', '    return o(p);', '  }', '}'), ['A 1-18', 'A.e 5-6', 'A.n 15-17']);
  });

  it('修飾字後面還沒打名稱時，修飾字不是建構子', () => {
    for (const header of ['public static (int x) {', 'public static {', 'private final {', 'public class {', 'public record {', 'static {']) {
      assert.deepStrictEqual(ranges('java', 'class A {', `  ${header}`, '  }', '  void b() {', '  }', '}'), ['A 1-6', 'A.b 4-5'], header);
    }
  });
});
