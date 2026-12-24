import * as assert from 'assert';
import { detect, lines, names, outline, ranges } from './helpers';

const objc = (...lines: string[]) => ranges('objective-c', ...lines);

describe('Objective-C 的類別與方法', () => {
  it('@interface、@implementation、@protocol 到 @end，方法以完整的選擇器命名', () => {
    assert.deepStrictEqual(
      objc('@interface A : NSObject <B, C>', '@property (nonatomic) int a;', '- (void)run;', '@end', '@protocol B <NSObject>', '- (void)go;', '@end', '@implementation A', '- (void)run {', '}', '+ (instancetype)a:(int)a b:(NSString *)b {', '}', '- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath', '{', '  return nil;', '}', '@end'),
      ['A 1-4', 'B 5-7', 'A 8-17', 'A.run 9-10', 'A.a:b: 11-12', 'A.tableView:cellForRowAtIndexPath: 13-16'],
    );
  });

  it('類別延伸與分類的名稱和類別本身分開', () => {
    assert.deepStrictEqual(objc('@interface A ()', '@end', '@interface A(B) <C>', '@end', '@implementation A (B)', '- (void)c {', '}', '@end', '@implementation A', '{', '  int _a;', '}', '- (void)d {', '}', '@end'), ['A () 1-2', 'A (B) 3-4', 'A (B) 5-8', 'A (B).c 6-7', 'A 9-15', 'A.d 13-14']);
  });

  it('選擇器的各種寫法：block 型別、沒有名稱的段落、不定參數、屬性、跨行、沒有寫型別', () => {
    assert.deepStrictEqual(
      objc(
        '@implementation A',
        '- (void (^)(NSString *, void (^)(int)))a {',
        '}',
        '- (void)b:(void (^)(BOOL ok, NSError *_Nullable error))b c:(id<D>)c {',
        '}',
        '- (int)d:(int)d :(int)e {',
        '}',
        '+ (NSString *)f:(NSString *)format, ... NS_FORMAT_FUNCTION(1,2) {',
        '}',
        '- (void)g __attribute__((objc_requires_super)) {',
        '}',
        '- (void)h:(int)h // 說明：(x) {',
        '        i:(int __unused)i',
        '        j:(int)__unused j k:(int)k',
        '{',
        '}',
        '-(IBAction) l : (id) sender{',
        '}',
        '- m {',
        '}',
        '- n:o p:(int)p {',
        '}',
        '- (void)q; {',
        '}',
        '- (NSDictionary<NSString *, id> *)',
        'r {',
        '}',
        '@end',
      ),
      ['A 1-28', 'A.a 2-3', 'A.b:c: 4-5', 'A.d:: 6-7', 'A.f: 8-9', 'A.g 10-11', 'A.h:i:j:k: 12-16', 'A.l: 17-18', 'A.m 19-20', 'A.n:p: 21-22', 'A.q 23-24', 'A.r 25-27'],
    );
  });

  it('方法內容：字串、字典、block、選擇器與 #pragma 不影響結尾', () => {
    assert.deepStrictEqual(
      objc('@implementation A', "#pragma mark - User's stuff", '- (void)a {', '  id d = @{ @"}": @[@"{", @\'}\'] };', '  [self b:^(int c) {', '    if (c) { return; }', '  }];', '  SEL s = @selector(a:b:);', '  int e = 1', '    - (int)f;', '#if X', '  if (d) {', '#else', '  if (s) {', '#endif', '  }', '}', '- (void)g {', '}', '@end'),
      ['A 1-20', 'A.a 3-17', 'A.g 18-19'],
    );
  });

  it('宣告、向前宣告、@protocol(…) 與註解不算', () => {
    assert.deepStrictEqual(objc('@class A, B;', '@protocol C;', '@protocol D, E;', '/* @interface F', '@end */', '// @implementation G', 'static BOOL h(id x) {', '  return [x conformsToProtocol:', '    @protocol(C)];', '}', '@interface I : J', '- (void)k;', '+ (int)l:(int)m;', '@end'), ['h 7-10', 'I 11-14']);
  });

  it('@implementation 裡外的 C 函式與 struct', () => {
    assert.deepStrictEqual(objc('static void a(void) {', '}', '@implementation B', 'static int c(int d) {', '  return d;', '}', 'struct e {', '  int f;', '};', '- (void)g {', '}', '@end', 'void h(void) {', '}'), ['a 1-2', 'B 3-12', 'B.c 4-6', 'B.e 7-9', 'B.g 10-11', 'h 13-14']);
    const kinds = outline(detect('@implementation A\nstatic int b(void) {\n}\nstatic int\nc(void)\n{\n}\n- (void)d {\n}\n@end\n', 'objective-c').symbols, false);
    assert.deepStrictEqual(kinds, { 'class A': { 'function b': {}, 'function c': {}, 'method d': {} } }, 'C 函式不是類別的方法');
  });

  it('沒有 @end 時停在下一個類別前面；同一行寫完', () => {
    assert.deepStrictEqual(objc('@implementation A', '- (void)b {', '}', '', '@implementation C', '- (void)d {', '}'), ['A 1-3', 'A.b 2-3', 'C 5-7', 'C.d 6-7']);
    assert.deepStrictEqual(objc('@interface A : B @end', '@interface C : D', '@end'), ['A 1-1', 'C 2-3']);
  });

  it('標頭檔用 C 或 C++ 開啟、.mm 檔，以及 CRLF', () => {
    for (const language of ['c', 'cpp', 'objective-cpp']) {
      assert.deepStrictEqual(ranges(language, '@interface A : B', '- (void)c;', '@end', '@implementation A', '- (void)c:(int)d', '        e:(int)f {', '}', '@end').join(), 'A 1-3,A 4-8,A.c:e: 5-7', language);
    }
    assert.deepStrictEqual(objc('@implementation A\r', '- (void)b:(int)c\r', '        d:(int)e\r', '{\r', '}\r', '@end\r'), ['A 1-6', 'A.b:d: 2-5']);
  });

  it('中文名稱', () => {
    assert.deepStrictEqual(names('objective-c', '@implementation 訂單', '- (void)計算:(int)金額 折扣:(int)折扣 {', '}', '@end'), ['訂單', '訂單.計算:折扣:']);
  });
});

describe('Objective-C 的方法標頭', () => {
  it('方法有屬性、陣列參數或修飾字', () => {
    assert.deepStrictEqual(
      ranges('objective-cpp', '@implementation A', '- (void)a:(int)x [[maybe_unused]] {}', '- (void)b:(int)c[4] d:(int)e {}', '- (void)f:(int)_Nullable x :(int)y {}', '- (void)g:(int)const x :(nonnull id)nonnull y :(int)z {}', '- (void)h ] {}', '@end'),
      ['A 1-7', 'A.a: 2-2', 'A.b:d: 3-3', 'A.f:: 4-4', 'A.g::: 5-5'],
    );
  });

  it('C++ 類別裡跨行的加減不是方法', () => {
    assert.deepStrictEqual(names('cpp', 'class Calc {', '  int x = a', '    + Foo{1};', '  int y = b', '    - (int)Bar{2};', '};', 'enum E {', '  c = d', '  + Foo{1}', '};'), ['Calc', 'E']);
  });

  it('分類前的型別參數有協定；和類別同名的 C 函式不是方法', () => {
    assert.deepStrictEqual(names('objective-c', '@interface NSArray<ObjectType : id<NSCopying>> (MyExt)', '- (void)bar;', '@end'), ['NSArray (MyExt)']);
    assert.deepStrictEqual(outline(detect(lines('@implementation Foo', 'static Foo(int x) {', '  return x;', '}', '@end'), 'objective-c').symbols), { 'class Foo@0-4': { 'function Foo@1-3': {} } });
  });

  it('#if 與 #else 的方法共用同一段內容', () => {
    assert.deepStrictEqual(ranges('objective-c', '@implementation Foo', '#ifdef X', '- (void)a {', '#else', '- (void)b:(int)c {', '#endif', '  return;', '}', '- (void)d; {', '}', '@end'), ['Foo 1-11', 'Foo.a 3-8', 'Foo.b: 5-8', 'Foo.d 9-10']);
  });
});
