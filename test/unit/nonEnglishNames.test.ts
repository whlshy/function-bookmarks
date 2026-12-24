import * as assert from 'assert';
import { makeAnchor } from '../../src/bookmarks/model';
import { relocateOnBranch, hashLine } from '../../src/bookmarks/relocate';
import { mergeRules } from '../../src/detection/engine';
import { BUILTIN_RULES } from '../../src/detection/languages';
import { allLetters, isNameChar, isNameStart, withAllLetters } from '../../src/detection/names';
import { DetectedSymbol, DetectionRule } from '../../src/detection/types';
import { detect, ranges } from './helpers';
import { SAMPLES } from './random/samples';

const flat = (list: readonly DetectedSymbol[]): DetectedSymbol[] => list.flatMap((s) => [s, ...flat(s.children)]);
const outline = (text: string, languageId: string) => flat(detect(text, languageId).symbols).map((s) => `${s.path} ${s.startLine + 1}-${s.endLine + 1}`);
const lines = (...list: string[]) => `${list.join('\n')}\n`;

const RESERVED = new Set(
  'var module data output provider check ephemeral locals terraform import moved removed init deinit constructor receive fallback SubShader Pass for self interface on operator assignment'.split(' '),
);
const WORD = /[A-Za-z_]\w*/g;
const STEMS = '甲乙丙丁戊己庚辛壬癸';
const RENAMES: Record<string, (name: string, index: number) => string> = {
  全部中文: (_name, i) => `函式${STEMS[i % 10]}${STEMS[Math.floor(i / 10) % 10]}${i >= 100 ? i : ''}`,
  中文開頭: (name) => `計算${name}`,
  中文結尾: (name) => `${name}計算`,
  關鍵字接中文: (name) => `${/^[A-Z]/.test(name) ? 'End' : 'end'}日期${name}`,
  重音字母: (name) => `${name}É`,
  日文與韓文: (name) => `${name}データ합계`,
  罕見漢字: (name) => `${name}𠮷`,
};

describe('中文等非英文的名稱', function () {
  this.timeout(60_000);

  it('Unicode 規定可以當名稱的字元都認得；空白與標點不算', () => {
    const missed: string[] = [];
    for (let code = 0x80; code < 0x10000; code++) {
      const ch = String.fromCharCode(code);
      if ((code < 0xd800 || code > 0xdfff) && /\p{ID_Continue}/u.test(ch) && !isNameChar(ch)) {
        missed.push(code.toString(16));
      }
    }
    assert.deepStrictEqual(missed, []);
    const notNames = '\u00A0\u1680\u2003\u3000\uFEFF\uFFFD，。、；：？！（）「」『』《》【】…—“”‘’·'.replace('·', '') + '→×÷±€£©®';
    assert.deepStrictEqual([...notNames].filter(isNameChar), []);
    assert.strictEqual(isNameChar(undefined), false);
    assert.strictEqual(isNameStart('9'), false);
    assert.strictEqual(isNameStart('計'), true);
  });

  it('規則裡的 \\w、\\b 與字母範圍都包含各國文字，其他部分不變', () => {
    assert.ok(allLetters(/^\w+$/).test('計算Total_1'));
    assert.ok(allLetters(/^[A-Za-z_][\w.-]*$/).test('計算.x-額'));
    assert.ok(!allLetters(/^[\w.-]+$/).test('a{b'));
    assert.ok(!allLetters(/^[^\w\s]+$/).test('計'));
    assert.ok(!allLetters(/\bend\b/).test('end日期'));
    assert.ok(!allLetters(/\bend\b/).test('日期end'));
    assert.ok(allLetters(/\b(?:if|end)\b/).test(' end;'));
    assert.strictEqual(allLetters(/\b(?<name>[A-Za-z_]\w*)\b/).exec(' 計算Total;')?.groups?.name, '計算Total');
    assert.strictEqual(allLetters(/a\b[^\w]/).test('a-'), true);
    assert.strictEqual(withAllLetters(String.raw`^[ \t]*\(\\w[^)]`), String.raw`^[ \t]*\(\\w[^)]`);
  });

  for (const [how, rename] of Object.entries(RENAMES)) {
    it(`所有語言的樣本：名稱改成「${how}」後，行號、範圍與層次都和原本相同`, () => {
      const problems: string[] = [];
      for (const sample of SAMPLES) {
        const before = flat(detect(sample.text, sample.languageId).symbols);
        const words = [...new Set(before.flatMap((s) => s.name.match(WORD) ?? []))].filter((w) => !RESERVED.has(w));
        const renamed = new Map(words.map((w, i) => [w, rename(w, i)]));
        const convert = (text: string) => text.replace(WORD, (w) => renamed.get(w) ?? w);
        const key = (s: DetectedSymbol, name: string) => `${s.kind} ${name} ${s.startLine}-${s.nameLine}-${s.endLine}`;
        const want = before.map((s) => key(s, convert(s.path)));
        const got = flat(detect(convert(sample.text), sample.languageId).symbols).map((s) => key(s, s.path));
        if (JSON.stringify(got) !== JSON.stringify(want)) {
          problems.push(`${sample.languageId}（${sample.name}）少了 ${want.filter((x) => !got.includes(x)).slice(0, 2).join('、')}，多了 ${got.filter((x) => !want.includes(x)).slice(0, 2).join('、')}`);
        }
      }
      assert.deepStrictEqual(problems, []);
    });
  }

  it('程式裡的變數名稱以關鍵字開頭或結尾時，不會當成關鍵字而算錯結尾', () => {
    assert.deepStrictEqual(outline(lines('CREATE PROCEDURE 結算 AS', 'BEGIN', '  SELECT END日期, 日期END, CASE編號, BEGIN時間 FROM 訂單;', 'END;', 'CREATE PROCEDURE 對帳 AS', 'BEGIN', '  SELECT 1;', 'END;'), 'sql'), ['結算 1-4', '對帳 5-8']);
    assert.deepStrictEqual(outline(lines('def 結算', 'end日期 = 1', '  x', 'end', 'def 對帳', 'end'), 'ruby'), ['結算 1-4', '對帳 5-6']);
    assert.deepStrictEqual(outline(lines('function 結算()', '  if總額 = 1', '  總額end = 2', '  end日期 = 3', 'end', 'function 對帳()', 'end'), 'julia'), ['結算 1-5', '對帳 6-7']);
    assert.deepStrictEqual(outline(lines('Sub 結算()', '  End日期 = 1', '  Sub總額 = 2', 'End Sub', 'Sub 對帳()', 'End Sub'), 'vb'), ['結算 1-4', '對帳 5-6']);
    assert.deepStrictEqual(outline(lines('class 訂單 {', '  if成立(x) {', '  }', '  return值() {', '  }', '}'), 'javascript'), ['訂單 1-6', '訂單.if成立 2-3', '訂單.return值 4-5']);
    assert.deepStrictEqual(outline(lines('static int if成立(int a) {', '  return a;', '}', 'int new訂單(int a) {', '  return a;', '}'), 'c'), ['if成立 1-3', 'new訂單 4-6']);
  });

  it('除號前面是中文變數時不會當成正規表示式，後面的函式照樣偵測得到', () => {
    assert.deepStrictEqual(outline(lines('const 平均 = 總額 / 2; function 甲() { return 1 / 3; }', 'const 乙 = 小計 / (稅 + 1) / 2, 丙 = () => { return /}/; };', 'function 丁() {', '}'), 'javascript').slice(-1), ['丁 3-4']);
    assert.deepStrictEqual(outline(lines('sub 甲 {', '  my $x = 總return / 2; # }', '}', 'sub 乙 {', '}'), 'perl'), ['甲 1-3', '乙 4-5']);
  });

  it('多行文字的結尾標記是中文時，裡面的內容不會被當成程式', () => {
    assert.deepStrictEqual(outline(lines('<?php', 'function 甲() {', '  $x = <<<說明', '  function 假() {', '說明;', '}', 'function 乙() {', '}'), 'php'), ['甲 2-6', '乙 7-8']);
    assert.deepStrictEqual(outline(lines('甲() {', '  cat <<說明', '假() {', '說明', '}', '乙() {', '}'), 'shellscript'), ['甲 1-5', '乙 6-7']);
    assert.deepStrictEqual(outline(lines('def 甲', '  x = <<~說明', '    def 假', '    end', '  說明', 'end', 'def 乙', 'end'), 'ruby'), ['甲 1-6', '乙 7-8']);
    assert.deepStrictEqual(outline(lines('CREATE FUNCTION 甲() RETURNS int AS $函式$', 'BEGIN', '  RETURN 1;', 'END;', '$函式$ LANGUAGE plpgsql;', 'CREATE FUNCTION 乙() RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql;'), 'sql'), ['甲 1-5', '乙 6-6']);
  });

  it('位移運算不會當成多行文字的開頭', () => {
    assert.deepStrictEqual(outline(lines('a() {', '  x=$((1<<n))', '  ((y=1<<k))', '  z=$[2<<m]', '}', 'b() {', '  cat <<EOF', 'c() {', 'EOF', '}'), 'shellscript'), ['a 1-5', 'b 6-10']);
    assert.deepStrictEqual(outline(lines('FLAG = 1<<BITS', 'list <<"item"', 'def a', '  x = <<TEXT', '    def no', 'TEXT', 'end', 'def b', 'end'), 'ruby'), ['a 3-7', 'b 8-9']);
    assert.deepStrictEqual(outline(lines('FROM a AS b', 'RUN echo $((1 <<n))', 'FROM c AS d'), 'dockerfile'), ['b 1-2', 'd 3-3']);
  });

  it('建構子要和類別同名：列舉常數、呼叫不會被當成建構子', () => {
    assert.deepStrictEqual(outline(lines('class 訂單 {', '  public 訂單(int a) {', '  }', '}', 'enum 顏色 {', '  紅色(1) {', '  };', '}'), 'java'), ['訂單 1-4', '訂單.訂單 2-3', '顏色 5-8']);
    assert.deepStrictEqual(outline(lines('class 訂單 {', '  訂單.空的(this.a) {', '  }', '  訂單(this.a);', '}'), 'dart'), ['訂單 1-5', '訂單.訂單.空的 2-3', '訂單.訂單 4-4']);
  });

  it('使用者自訂的規則照原本的意思，不改變 \\w 與 \\b', () => {
    const own = { id: 'note', languages: ['python'], pattern: String.raw`^#[ ](?<name>TODO)\b`, kind: 'heading' as const, body: 'line' as const, matchRaw: true };
    const replaced = { id: 'py-def', languages: ['python'], pattern: String.raw`^def (?<name>\w+)`, kind: 'function' as const, body: 'line' as const };
    const rules = mergeRules(BUILTIN_RULES, [own, replaced], []);
    assert.strictEqual(rules.find((r) => r.id === 'note')?.allLetters, undefined);
    assert.ok(!rules.find((r) => r.id === 'py-def')?.allLetters);
    assert.ok(mergeRules(BUILTIN_RULES, [{ ...replaced, pattern: undefined } as never], []).find((r) => r.id === 'py-class')?.allLetters);
  });

  it('整行都是中文時，前後文改變也找得回書籤', () => {
    const before = ['a = 1', 'b = 2', '# 計算每月總額', 'c = 3', 'd = 4'];
    const after = ['x = 1', 'y = 2', 'z = 3', '  # 計算每月總額', 'w = 5'];
    const input = { oldHashes: before.map(hashLine), newLines: after, switched: false };
    assert.deepStrictEqual(relocateOnBranch({ ...input, bookmarks: [{ id: 'zh', line: 2, anchor: makeAnchor(before, 2) }] }), [{ id: 'zh', line: 3 }]);
  });

  it('F# 用 and 接續的定義，跟著前面的 let 或 type 判斷是函式還是型別', () => {
    const kinds = (...list: string[]) => flat(detect(lines(...list), 'fsharp').symbols).map((s) => `${s.kind} ${s.path}`);
    assert.deepStrictEqual(kinds('let rec 計算 (x: int) =', '    輔助 (x - 1)', 'and 輔助 (y: int) =', '    y + 1', 'and 其他 () =', '    1', 'and 最後 = fun y ->', '    y'), ['function 計算', 'function 輔助', 'function 其他', 'function 最後']);
    assert.deepStrictEqual(kinds('type 訂單 =', '    { 明細: 項目 list }', 'and 項目 =', '    { 數量: int }', 'and [<Struct>] 價格(x: int) =', '    member _.X = x'), ['class 訂單', 'class 項目', 'class 價格', 'method 價格.X']);
    assert.deepStrictEqual(kinds('let rec Calc (x: int) =', '    Help x', 'and Help (y: int) =', '    y', 'type A =', '    | B of c', 'and c (x: int) =', '    member _.X = x'), ['function Calc', 'function Help', 'class A', 'class c', 'method c.X']);
  });

  it('建構子一定和類別同名，底線開頭與小寫的類別也一樣', () => {
    const dartRules = flat(detect(lines('enum _顏色 {', '  _紅色(1);', '  final int v;', '  const _顏色(this.v);', '}', 'class _訂單 {', '  _別的方法() {}', '}'), 'dart').symbols).map((s) => `${s.path} ${s.ruleId}`);
    assert.deepStrictEqual(dartRules, ['_顏色 dart-type', '_顏色._顏色 dart-ctor', '_訂單 dart-type', '_訂單._別的方法 dart-method']);
    assert.deepStrictEqual(outline(lines('class école {', '  école() {}', '}', 'class e\u0301cole {', '  e\u0301cole() {}', '}', 'class order {', '  order() {}', '}'), 'java').filter((x) => x.includes('.')).length, 3);
    assert.deepStrictEqual(outline(lines('enum Color {', '  RED(1) {', '    int f() { return 1; }', '  };', '  Color(int v) {}', '}'), 'java'), ['Color 1-6', 'Color.f 3-3', 'Color.Color 5-5']);
    assert.deepStrictEqual(outline(lines('class Box {', '  public <T> Box(T x) {', '  }', '  void f() {', '    if (x) {', '    }', '    Box(1);', '  }', '}'), 'java'), ['Box 1-9', 'Box.Box 2-3', 'Box.f 4-8']);
  });

  it('Groovy 方法裡面的指令不會被當成函式', () => {
    assert.deepStrictEqual(outline(lines('class 訂單 {', '  void 執行() {', '    如果 條件(x) {', '      println x', '    }', '    Task run(x) {', '    }', '  }', '}', '訂單 建立(x) {', '}'), 'groovy'), ['訂單 1-9', '訂單.執行 2-8', '建立 10-11']);
  });

  it('on 後面接中文的屬性不是網頁事件', () => {
    assert.deepStrictEqual(outline(lines('obj.on計算 = () => {', '  return 1;', '};', 'el.onclick = () => {', '};'), 'javascript'), ['el click 4-5']);
    assert.deepStrictEqual(outline(lines('<div on計算="run()">hi</div>', '<div onclick="run()">hi</div>'), 'html').map((s) => s.split(' ')[0]), ['div']);
  });

  it('Julia 的名稱可以有數學符號與下標，不包含標點與全形空白', () => {
    const found = (...list: string[]) => flat(detect(lines(...list), 'julia').symbols).map((s) => s.name);
    assert.deepStrictEqual(found('module 模組。', 'end', 'struct 結構，', 'end', 'module 空白\u3000', 'end'), ['模組', '結構', '空白']);
    assert.deepStrictEqual(found('function 甲()', "  x = 「'\"'", 'end', 'function 乙()', '  1', 'end'), ['甲', '乙']);
    assert.deepStrictEqual(found('function ∇f₁(x′)', '  end₁ = x′', '  ∂end = 2', '  if₂ = 3', 'end', 'α²(x) = x^2', '∑ᵢ(x) = x', 'function g!()', 'end'), ['∇f₁', 'α²', '∑ᵢ', 'g!']);
  });

  it('數字不能當名稱的開頭，標點不算名稱', () => {
    assert.strictEqual(isNameStart('０'), false);
    assert.strictEqual(isNameStart('٣'), false);
    assert.strictEqual(isNameChar('０'), true);
    assert.deepStrictEqual([...'،؛؟।॥;՝־'].filter(isNameChar), []);
    assert.deepStrictEqual(outline(lines('def ０１():', '    pass', 'def 第０１個():', '    pass'), 'python'), ['第０１個 3-4']);
  });

  it('只覆寫內建規則的開頭時，結尾照樣認得各國文字；反過來也一樣', () => {
    const base = BUILTIN_RULES.find((r) => r.body === 'pair' && r.allLetters && r.end?.includes('\\b'))!;
    const patternOnly = { id: base.id, pattern: String.raw`^module (?<name>\S+)` } as DetectionRule;
    const endOnly = { id: base.id, end: String.raw`\bdone\b` } as DetectionRule;
    const merged = (own: DetectionRule) => mergeRules(BUILTIN_RULES, [own], []).find((r) => r.id === base.id)!;
    assert.deepStrictEqual([merged(patternOnly).pattern, merged(patternOnly).end, !!merged(patternOnly).allLetters], [patternOnly.pattern, withAllLetters(base.end!), false]);
    assert.deepStrictEqual([merged(endOnly).pattern, merged(endOnly).end, !!merged(endOnly).allLetters], [withAllLetters(base.pattern), endOnly.end, false]);
  });

  it('太短的內容不拿來找回書籤，各種寫法的標準相同', () => {
    const found = (text: string) => {
      const before = ['a', 'b', text, 'c', 'd'];
      return relocateOnBranch({ oldHashes: before.map(hashLine), newLines: ['x', 'y', 'z', `  ${text}`, 'w'], switched: false, bookmarks: [{ id: '1', line: 2, anchor: makeAnchor(before, 2) }] })[0].line === 3;
    };
    assert.deepStrictEqual(['éé', 'e\u0301e\u0301', '計算', '𠮷𠮷'].map(found), [true, true, true, true]);
    assert.deepStrictEqual(['計', '𠮷', 'é', 'ab'].map(found), [false, false, false, false]);
  });
});

describe('縮排用了不換行空白或全形空白', () => {
  it('靠縮排判斷範圍的語言，範圍與上下層都正確；BOM 不算縮排', () => {
    for (const space of ['\u00a0', '\u3000', '\u2003']) {
      const indented = (...ls: string[]) => ls.map((l) => l.replace(/^ +/, (spaces) => space.repeat(spaces.length)));
      assert.deepStrictEqual(ranges('python', ...indented('class A:', '  def f(self):', '    return 1', '', '  def g(self):', '    return 2', 'def h():', '  pass')), ['A 1-6', 'A.f 2-3', 'A.g 5-6', 'h 7-8'], JSON.stringify(space));
      assert.deepStrictEqual(ranges('scala', ...indented('class A:', '  def f(x: Int) =', '    x', 'object B')), ['A 1-3', 'A.f 2-3', 'B 4-4'], JSON.stringify(space));
      assert.deepStrictEqual(ranges('gdscript', ...indented('class A:', '  func f():', '    pass', 'func g():', '  pass')), ['A 1-3', 'A.f 2-3', 'g 4-5'], JSON.stringify(space));
      assert.deepStrictEqual(ranges('fsharp', ...indented('let f x =', '  x', 'let g y =', '  y')), ['f 1-2', 'g 3-4'], JSON.stringify(space));
    }
    assert.deepStrictEqual(ranges('python', '\ufeffclass A:', ' def f(self):', '  return 1', 'def g():', ' pass'), ['A 1-3', 'A.f 2-3', 'g 4-5']);
    assert.deepStrictEqual(ranges('fsharp', '\ufeffmodule A =', ' let f x =', '  x', 'module B =', ' let g y =', '  y'), ['A 1-3', 'A.f 2-3', 'B 4-6', 'B.g 5-6']);
  });
});
