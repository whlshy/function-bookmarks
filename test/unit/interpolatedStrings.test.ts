import * as assert from 'assert';
import { ranges } from './helpers';

const TEMPLATES: Record<string, (literal: string) => string[]> = {
  kotlin: (s) => ['fun a() {', `  val x = ${s}`, '}', 'fun b() {', '}'],
  swift: (s) => ['func a() {', `  let x = ${s}`, '}', 'func b() {', '}'],
  scala: (s) => ['def a() = {', `  val x = ${s}`, '}', 'def b() = {', '}'],
  php: (s) => ['<?php function a() {', `  $x = ${s};`, '}', 'function b() {', '}'],
  python: (s) => ['def a():', `  x = ${s}`, '  # }', 'def b():', '  pass'],
  java: (s) => ['class a {', `  String x = ${s};`, '}', 'class b {', '}'],
  groovy: (s) => ['def a() {', `  x = ${s}`, '}', 'def b() {', '}'],
};

function check(languageId: string, literals: string[]): void {
  for (const literal of literals) {
    const extra = literal.split('\n').length - 1;
    const lines = TEMPLATES[languageId](literal).flatMap((line) => line.split('\n'));
    const firstEnd = languageId === 'python' ? 2 : 3;
    assert.deepStrictEqual(ranges(languageId, ...lines), [`a 1-${firstEnd + extra}`, `b ${4 + extra}-${5 + extra}`], `${languageId}：${literal}`);
  }
}

describe('字串插值裡的引號、括號與換行不影響範圍', () => {
  it('Kotlin 與 Scala', () => {
    check('kotlin', ['"${m["{"]}"', '"""{ "${m["}"]}" """', '"${if (x) "{" else """}"""}"', '"\\${"', '"$x{"', '"${m[\'"\']}{"', '"${f("${g("}")}")}{"', '"${a.map {\n it + "}"\n }}"', '""""{""""']);
    check('scala', ['s"${m("{")}"', 'f"""${m("}")}{"""', '"${"', '"""${"""', "s\"${'\"'}{\""]);
  });

  it('Swift', () => {
    check('swift', ['"\\(m["{"])"', '#"a"{"\\("#', '#"\\#(m["{"])\\"#', '"""\n{ " \\(m["}"])\n"""', '"\\\\("', '"it\'s {"', '##"{"#{"##']);
  });

  it('PHP 的雙引號與反引號', () => {
    check('php', ['"{$m["{"]}"', '"${m["}"]}{"', '`echo "{" {$m["}"]}`', '"{ $m"', "'{$m[\"'", '"\\{$m{"', '"a\n{"']);
  });

  it('Python 的 f-string', () => {
    check('python', ["f\"{m[\"#\"]}\" + (\n1)", "f'{m['(']}'", "rf'''{m[\"'''\"]}('''", "f'{{('", "f'{x:>{w}}('", "f'{x!r:%H:%M}('", "'{(' f'{x}('", "f'{\n x}(' + '('", "b'\\'('"]);
  });

  it('Java 的文字區塊與 Groovy', () => {
    check('java', ['"""\n{ " \\""" {\n"""', '"{\\"{"', "'\"' + \"{\" + '{'"]);
    check('groovy', ['"${m["{"]}"']);
  });

  it('還沒打完的插值只影響那一行', () => {
    for (const [languageId, literal] of [['kotlin', '"${m'], ['kotlin', '"{ ${m('], ['swift', '"{ \\(m'], ['python', 'f"( {m'], ['csharp', '$"{']]) {
      const lines = languageId === 'csharp' ? ['class a {', literal, '}', 'class b {', '}'] : TEMPLATES[languageId](literal);
      assert.deepStrictEqual(ranges(languageId, ...lines).map((s) => s.split('-')[0]), ['a 1', 'b 4'], literal);
    }
  });

  it('大量沒有結尾的插值不會變慢', () => {
    const start = performance.now();
    for (const [languageId, part] of [['kotlin', '"${'], ['kotlin', '"""${'], ['swift', '"\\('], ['swift', '#'], ['php', '<?php "{$'], ['python', 'f"{'], ['python', "f'''{"], ['csharp', '$"{'], ['csharp', '$$"""{{'], ['scala', 's"${']]) {
      ranges(languageId, part.repeat(10_000));
      ranges(languageId, `${part}\n`.repeat(10_000));
    }
    assert.ok(performance.now() - start < 8000, `花了 ${Math.round(performance.now() - start)} 毫秒`);
  }).timeout(20_000);
});
