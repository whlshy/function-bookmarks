import * as assert from 'assert';
import { ShellCommands } from '../../src/detection/shellCommands';
import { ranges } from './helpers';

const shell = (...lines: string[]) => ranges('shellscript', ...lines);

describe('Shell 的函式範圍', () => {
  it('變數名稱以關鍵字開頭又接非英文字時，不是關鍵字', () => {
    for (const assigned of ['fi結果=1', 'if條件=1', 'done完成=1', 'esac結束=1']) {
      assert.deepStrictEqual(shell('計算() if true; then', `    ${assigned}`, '    echo $fi結果', '  fi', '對帳() {', '  echo ok', '}'), ['計算 1-4', '對帳 5-7'], assigned);
    }
  });

  it('case 的樣式是關鍵字，或含有大括號與括號', () => {
    for (const pattern of ['if)', 'for|while)', '(select)', 'a | until )', '*})', '{)', '}*)', 'a})', '(*{)', '@(a|}|b))', '[{])', '"}")', '\\{)', '${1%\\}})']) {
      const body = [`  case "$1" in ${pattern} echo 1 ;;`, `    ${pattern} echo 2 ;;`, '    # 說明 } )', `    ${pattern} echo 3 ;&`, `    ${pattern} if true; then echo "}"; fi ;;`, '  esac', '  echo still'];
      assert.deepStrictEqual(shell('foo() {', ...body, '}', 'bar() {', '  echo hi', '}'), ['foo 1-9', 'bar 10-12'], pattern);
      assert.deepStrictEqual(shell('foo() if true; then', ...body, 'fi', 'bar() {', '  echo hi', '}'), ['foo 1-9', 'bar 10-12'], pattern);
      assert.deepStrictEqual(shell('foo() case "$1"', '  in', `  ${pattern} echo 1`, 'esac', 'bar() {', '  echo hi', '}'), ['foo 1-4', 'bar 5-7'], pattern);
    }
  });

  it('case 判斷的變數名稱也是 case', () => {
    assert.deepStrictEqual(shell('foo() {', '  case "$case" in *})', '    echo 1 ;; esac', '}', 'bar() {', '}'), ['foo 1-4', 'bar 5-6']);
  });

  it('雙引號的指令替換裡有 case 時，樣式的右括號不是指令的結尾', () => {
    assert.deepStrictEqual(shell('foo() {', '  x="$(case $1 in a) echo "}" ;; b) echo 2 ;; esac)"', '}', 'bar() {', '}'), ['foo 1-3', 'bar 4-5']);
  });

  it('用 if、for、小括號當內容的函式可以巢狀，也可以不寫小括號', () => {
    assert.deepStrictEqual(
      shell('foo() if true; then', '  bar() if x; then', '    :', '  fi', '  baz () (', '    echo $(date) for you', '  )', 'fi', 'function qux for x in a; do', '  echo $(date) if', 'done', 'function quux', 'case a in', '  b) echo done ;;', 'esac'),
      ['foo 1-8', 'foo.bar 2-4', 'foo.baz 5-7', 'qux 9-11', 'quux 12-15'],
    );
  });

  it('大量沒有結尾的函式不會變慢', () => {
    const start = performance.now();
    for (const line of ['a() if true; then', 'a() (', 'a() case x in', 'function a for']) {
      shell(...Array.from({ length: 20_000 }, () => line));
    }
    assert.ok(performance.now() - start < 4000, `花了 ${Math.round(performance.now() - start)} 毫秒`);
  }).timeout(20_000);

  it('小括號裡的大括號群組', () => {
    assert.deepStrictEqual(shell('foo() {', '  ( { a; })', '  x=$( { b', '  })', '}', 'bar() {', '}'), ['foo 1-5', 'bar 6-7']);
  });

  it('for、select 的 in 後面不是樣式', () => {
    assert.deepStrictEqual(shell('foo() {', '  for x in a b; do (echo {); done', '  for x in {', '  do echo; done', '}', '}', 'bar() {', '}').slice(-1), ['bar 7-8']);
  });

  it('展開裡的 $\'…\' 可以跳脫單引號；陣列名稱可以不是英文', () => {
    assert.deepStrictEqual(shell('foo() {', "  x=${1:-$'\\'}'}", '  echo hi', '}', 'bar() {', '  echo world', '}'), ['foo 1-4', 'bar 5-7']);
    assert.deepStrictEqual(shell('foo() {', '  計數[}]=1', '  計數[1<<n]=1', '  echo hi', '}', 'bar() {', '  echo ok', '}'), ['foo 1-5', 'bar 6-8']);
  });

  it('大量 case 樣式不會變慢', () => {
    const start = performance.now();
    for (const part of [';;', ';;"', ';; a(', 'case a in ', 'case a in b) ;; ', ';; a\n', 'case ']) {
      shell(part.repeat(20_000));
    }
    assert.ok(performance.now() - start < 4000, `花了 ${Math.round(performance.now() - start)} 毫秒`);
  }).timeout(20_000);

  it('參數裡的 case、in、function 與關鍵字不是語法', () => {
    assert.deepStrictEqual(shell('foo() {', '  x="$(echo test case in progress)"', '}', 'bar() {', '  echo "1) item"', '}'), ['foo 1-3', 'bar 4-6']);
    assert.deepStrictEqual(shell('foo() {', '  a="$(b=(case c in d); echo "e")"', '  echo x; case $1 in a) y;; esac; echo in })', '}', 'bar() {', '}'), ['foo 1-3', 'bar 5-6']);
    for (const words of ['function baz fi', 'then fi', 'do if', 'else for', 'time done']) {
      assert.deepStrictEqual(shell('bar() if true; then', `  echo ${words}`, '  echo bar', 'fi', 'qux() {', '}'), ['bar 1-4', 'qux 5-6'], words);
    }
  });

  it('函式內容直接是 case，或 case 裡又有 case', () => {
    assert.deepStrictEqual(shell('function foo case $1 in', '  *}) echo ;;', 'esac', 'baz() case $1 in', '  *}) echo ;;', 'esac', 'bar() {', '}'), ['foo 1-3', 'baz 4-6', 'bar 7-8']);
    assert.deepStrictEqual(shell('x() {', '  function foo case $1 in', '    *}) echo ;;', '  esac', '}', 'bar() {', '}'), ['x 1-5', 'x.foo 2-4', 'bar 6-7']);
    assert.deepStrictEqual(shell('foo() {', '  case $1 in', '    a) case $2 in b) x="$(case c in *}) echo ")";; esac)" ;; esac ;;', '    *}) echo ;;', '  esac', '  case a in esac; x="$(for ((;;)); do echo "a)"; done)"', '}', 'bar() {', '}'), ['foo 1-7', 'bar 8-9']);
  });

  it('for 的雙分號不是 case 的分隔；大括號後面直接接關鍵字', () => {
    assert.deepStrictEqual(shell('foo() {', '  x="$(for ((;;)); do echo "a"; break; done)"', '  for ((;;)) { echo; break; }', '}', 'bar() {', '}'), ['foo 1-4', 'bar 5-6']);
    assert.deepStrictEqual(shell('foo() {', '  for ((i=0; i<3; i++)) {', '    echo', '  }', '  while ((x)) {', '  }', '}', 'for-each() {', '}'), ['foo 1-7', 'for-each 8-9']);
    assert.deepStrictEqual(shell('foo() if a; then { b; } fi', 'bar() if a; then echo ${b} fi', '  echo ${c}; fi', 'baz() {', '  echo $(d) case e in f; echo "g) h"', '}', 'qux() {', '}'), ['foo 1-1', 'bar 2-3', 'baz 4-6', 'qux 7-8']);
  });

  it('關鍵字後面直接接另一個關鍵字', () => {
    assert.deepStrictEqual(shell('foo() if a; then if b; then', '  echo c', 'fi fi', 'bar() if ! a; then while ! b; do if c; then', '  d', 'fi done fi', 'baz() {', '}'), ['foo 1-3', 'bar 4-6', 'baz 7-8']);
  });

  it('case 與 in 之間有註解或空行、in 後面直接接括號、樣式用反斜線換行', () => {
    assert.deepStrictEqual(shell('foo() {', '  case "$1"', "    # it's )", '', '  in', '    *}) echo 1 ;;', '  esac', '}', 'bar() {', '}'), ['foo 1-8', 'bar 9-10']);
    assert.deepStrictEqual(shell('foo() {', '  case "$1" in(*}) echo 1 ;; esac', '  echo still', '}', 'bar() {', '}'), ['foo 1-4', 'bar 5-6']);
    assert.deepStrictEqual(shell('foo() {', '  case \\', '    "$(echo "a b" | tr } x)" in', '    a | \\', '    *}) echo 1 ;;', '  esac', '}', 'bar() {', '}'), ['foo 1-7', 'bar 8-9']);
    assert.deepStrictEqual(shell('foo() {', '  if a; then case ${1:-x y} in *}) echo 1 ;; esac; fi', '  ! case `uname -s` in *}) echo 1 ;; esac', '}', 'bar() {', '}'), ['foo 1-4', 'bar 5-6']);
  });

  it('反斜線續行接在 case 前後', () => {
    assert.deepStrictEqual(shell('foo() {', '  if true; then\\', '  case $1 in', '    *}) echo ;;', '  esac', '  fi', '}', 'bar() {', '}'), ['foo 1-7', 'bar 8-9']);
    assert.deepStrictEqual(shell('foo() {', '  case a\\', ' in *}) echo ;; esac', '}', 'bar() {', '}'), ['foo 1-4', 'bar 5-6']);
  });

  it('大括號展開後面的字不是關鍵字', () => {
    assert.deepStrictEqual(shell('foo() if true; then', '  echo {a,b} fi', '  cp f.{1,2} done', 'fi', 'bar() {', '}'), ['foo 1-4', 'bar 5-6']);
  });

  it('命令替換裡的參數剛好是 case … in', () => {
    for (const words of ['echo function bar case a in b', 'echo hi! case a in b', 'local a=() case x in b', 'for x\n  in case a in b; do echo; done']) {
      const last = 3 + words.split('\n').length - 1;
      assert.deepStrictEqual(shell('foo() {', `  x="$(${words})"`, '}', 'bar() {', '  echo "1) item"', '}'), [`foo 1-${last}`, `bar ${last + 1}-${last + 3}`], words);
    }
  });

  it('子殼層、大括號或空的 case 後面直接接結束的關鍵字', () => {
    for (const body of ['case a in esac', 'case "$1 b" in esac', 'if true; then (echo hi) fi', 'for x in a; do (echo hi) done', 'case $1 in a) (echo hi) esac', 'case $1 in a) { echo hi; } esac']) {
      assert.deepStrictEqual(shell(`foo() ${body}`, 'bar() {', '}'), ['foo 1-1', 'bar 2-3'], body);
      assert.deepStrictEqual(shell('foo() {', `  ${body}`, '  for ((;;)) { x="$(for ((;;)); do echo "a)"; done)"; }', '}', 'bar() {', '}'), ['foo 1-4', 'bar 5-6'], body);
    }
    assert.deepStrictEqual(shell('foo() if true; then', '  echo $(hi) fi', '  echo <(hi) fi', 'fi', 'bar() {', '}'), ['foo 1-4', 'bar 5-6']);
  });

  it('一行有很多 case … in 時不會變慢', () => {
    const start = performance.now();
    for (const part of ['case a in ', 'then ', 'function a ', '! ', '} fi ', '(a) fi ', '${a} ', '$(a) if ', 'if done ', 'if fi ']) {
      shell('foo() if true; then', `  echo ${part.repeat(10_000)} fi`, 'fi');
      shell('foo() if true; then', `  ${part.repeat(10_000)} fi`, 'fi');
    }
    assert.ok(performance.now() - start < 3000, `花了 ${Math.round(performance.now() - start)} 毫秒`);
  }).timeout(20_000);

  it('大括號群組、子殼層與一般參數後面的關鍵字', () => {
    for (const body of ['if true; then { echo hi&} fi', 'if true; then { (echo hi)} fi', 'case $1 in a) { echo hi&} esac', 'case $1 in a) { (echo hi)} esac', 'for x in a; do { echo hi&} done', 'if (true) then echo if; fi', 'while (a) do { b; } done', 'for x in a; { echo $x; }', 'time -p if ! (a) then b; fi', 'case in in in) echo;; esac']) {
      if (!/^(?:for x in a; \{|time)/.test(body)) {
        assert.deepStrictEqual(shell(`foo() ${body}`, 'bar() { :; }'), ['foo 1-1', 'bar 2-2'], body);
      }
      assert.deepStrictEqual(shell('foo() if true; then', `  ${body}`, 'fi', 'bar() { :; }'), ['foo 1-3', 'bar 4-4'], body);
    }
    for (const words of ['@(a|b) fi', '@(a|b) if', '+(a) done', '!(a) case', '$((1+1)) fi', '$() fi', '} fi', '2>&1 fi', 'a &>/dev/null fi', '>| b fi', 'a=1 if', '"a" if', 'a\\ if', '${a} fi', '`a` fi']) {
      assert.deepStrictEqual(shell('foo() if true; then', `  echo ${words}`, 'fi', 'bar() { :; }'), ['foo 1-3', 'bar 4-4'], words);
    }
    assert.deepStrictEqual(shell('foo() if true; then', '  local a=() fi', '  a=1 if', '  [[ a && if == b ]]', 'fi', 'bar() { :; }'), ['foo 1-5', 'bar 6-6']);
  });

  it('命令替換後面的 case、樣式裡的 esac 與跨行的主詞', () => {
    assert.deepStrictEqual(shell('foo() {', '  x="$(echo $() case a in b)"', '  y="$(a=() case x in b)"', '}', 'bar() {', '  echo "1) item"', '}'), ['foo 1-4', 'bar 5-7']);
    assert.deepStrictEqual(shell('foo() {', '  case $1 in', '    a) echo @(x|y) esac ;;', '    *}) echo 1 ;;', '  esac', '}', 'bar() { :; }'), ['foo 1-6', 'bar 7-7']);
    for (const header of [['case a', '  in esac'], ['case a \\', 'in esac'], ['case "a', 'b" in esac']]) {
      assert.deepStrictEqual(shell(`foo() ${header[0]}`, header[1], 'bar() { :; }'), ['foo 1-2', 'bar 3-3'], header[1]);
    }
    assert.deepStrictEqual(shell('foo() {', '  echo \\\\', '  case $1 in', '    *}) echo 1 ;;', '  esac', '}', 'bar() { :; }'), ['foo 1-6', 'bar 7-7']);
  });

  it('跳脫的大括號與括號是一般文字；case 的樣式不是函式', () => {
    assert.deepStrictEqual(shell('foo() {', '  grep \\} a | tr \\( \\{', '  echo \\"', '}', 'bar() { :; }'), ['foo 1-4', 'bar 5-5']);
    assert.deepStrictEqual(shell('foo() {', '  case a', '  in (a|b) (x) ;;', '  esac', '}', 'bar() { :; }'), ['foo 1-5', 'bar 6-6']);
  });

  it('陣列、樣式與條件的括號還沒關時，後面的函式不受影響', () => {
    for (const unfinished of ['a=(1 2', 'echo @(a|b', '[[ ( a == b', 'echo (']) {
      assert.deepStrictEqual(shell('foo() {', `  ${unfinished}`, '}', 'bar() if true; then', '  echo hi', 'fi', 'baz() {', '  echo ok', '}'), ['foo 1-3', 'bar 4-6', 'baz 7-9'], unfinished);
      assert.deepStrictEqual(shell('foo() {', `  ${unfinished}`, '}', 'function bar {', '  case $1 in', '    *}) echo 1 ;;', '  esac', '}', 'baz() {', '  echo ok', '}'), ['foo 1-3', 'bar 4-8', 'baz 9-11'], unfinished);
    }
    assert.deepStrictEqual(shell('foo() if true; then', '  a=(', '    fi', '    {', '    }', '    function', '  )', 'fi', 'bar() { :; }'), ['foo 1-8', 'bar 9-9']);
  });

  it('case 的樣式以 esac 開頭', () => {
    for (const pattern of ['esac.txt', 'esac/a', 'esac*', 'esac"a"', 'esac?', 'esac$x', '*|esac.txt']) {
      assert.deepStrictEqual(shell('foo() (', '  case $1 in', `    ${pattern}) echo 1 ;;`, '  esac', ')', 'bar() { :; }'), ['foo 1-5', 'bar 6-6'], pattern);
      assert.deepStrictEqual(shell('foo() {', `  x="$(case $1 in ${pattern}) echo "}" ;; esac)"`, '}', 'bar() { :; }'), ['foo 1-3', 'bar 4-4'], pattern);
      assert.deepStrictEqual(shell('foo() {', '  case $1 in', `    ${pattern} | *}) echo 1 ;;`, '  esac', '}', 'bar() { :; }'), ['foo 1-5', 'bar 6-6'], pattern);
    }
  });

  it('變數的大括號還沒關時，不會跳到很後面的大括號', () => {
    const filler = Array.from({ length: 60 }, () => `# ${'說明 '.repeat(15)}`);
    for (const unclosed of ['${a', '$[a']) {
      assert.deepStrictEqual(shell('foo() if true; then', `  echo ${unclosed}`, 'fi', ...filler, 'bar() if [ -f x ]; then', '  echo hi', 'fi', 'baz() {', '  echo ok', '}'), ['foo 1-3', 'bar 64-66', 'baz 67-69'], unclosed);
    }
  });

  it('迴圈的內容用大括號、沒有 done', () => {
    for (const loop of ['for ((i=0; i<3; i++)) {', 'for x in a b; {', 'for x in a b;\n  {', 'for x\n  {', 'select x in a b; {', 'while [[ a ]] {', 'if [[ a ]] {', 'if (( a )) {', 'repeat 3 {', 'for x (a b) {', 'for k v (a 1 b 2) {']) {
      const [first, ...others] = loop.split('\n');
      const extra = others.length;
      assert.deepStrictEqual(shell('foo() for y in 1 2; do', `  ${first}`, ...others, '    if a; then { echo $x; }; fi', '  }', '  echo still', 'done', 'bar() { :; }'), [`foo 1-${6 + extra}`, `bar ${7 + extra}-${7 + extra}`], loop);
      if (!loop.startsWith('repeat')) {
        assert.deepStrictEqual(shell(`foo() ${first}`, ...others, '    { echo $x; }', '}', 'bar() { :; }'), [`foo 1-${3 + extra}`, `bar ${4 + extra}-${4 + extra}`], loop);
      }
    }
    assert.deepStrictEqual(shell('foo() if [[ a ]] {', '  b', '} elif [[ c ]] {', '  d', '} else {', '  e', '}', 'bar() { :; }'), ['foo 1-7', 'bar 8-8']);
  });

  it('zsh 只有一行的迴圈與 repeat', () => {
    for (const loop of ['for x in a b; echo $x', 'for x (a b) echo $x', 'while (( x-- )) echo $x', 'if [[ a ]] echo $x', 'repeat 3 echo hi', 'repeat 3 do echo hi; done', 'repeat 3; do', 'repeat 3 if false; then echo 1; fi']) {
      const body = loop.endsWith('; do') ? [`  ${loop}`, '    echo hi', '  done'] : [`  ${loop}`];
      assert.deepStrictEqual(shell('foo() for y in 1 2; do', ...body, '  echo still', 'done', 'bar() { :; }'), [`foo 1-${3 + body.length}`, `bar ${4 + body.length}-${4 + body.length}`], loop);
    }
    assert.deepStrictEqual(shell('foo() for x in a b; echo $x', 'bar() { :; }'), ['foo 1-1', 'bar 2-2']);
  });

  it('跨行的雙中括號裡有關鍵字', () => {
    const cases = [['[[ a == b &&', '   fi == c ]]'], ['[[ a == b', '   && fi == c ]]'], ['[[ a ||', '   # 說明', '   done ]]'], ['[[ ( a ||', '   fi ) ]]'], ['[[', '   fi ]]']];
    for (const test of cases) {
      assert.deepStrictEqual(shell('foo() if true; then', ...test, '  echo still', 'fi', 'bar() { :; }'), [`foo 1-${3 + test.length}`, `bar ${4 + test.length}-${4 + test.length}`], test.join(' '));
    }
    assert.deepStrictEqual(shell('foo() if true; then', '  [[ a == b', 'fi', 'bar() { :; }'), ['foo 1-3', 'bar 4-4']);
  });

  it('coproc 可以先寫名稱再寫指令', () => {
    for (const command of ['if true; then echo 1; fi', 'case $1 in *}) echo 1 ;; esac', '{ if a; then b; fi; }', '( if a; then b; fi )', 'while a; do b; done']) {
      for (const name of ['', 'myproc ']) {
        assert.deepStrictEqual(shell('foo() if true; then', `  coproc ${name}${command}`, '  echo still', 'fi', 'bar() { :; }'), ['foo 1-4', 'bar 5-5'], name + command);
        assert.deepStrictEqual(shell('foo() {', `  coproc ${name}${command}`, '}', 'bar() { :; }'), ['foo 1-3', 'bar 4-4'], name + command);
      }
    }
    assert.deepStrictEqual(shell('foo() if true; then', '  coproc echo fi if', 'fi', 'bar() { :; }'), ['foo 1-3', 'bar 4-4']);
  });

  it('case 的樣式裡有命令替換', () => {
    for (const pattern of ['$(echo a; echo b) | *}', '$(case $2 in a) echo b;; esac) | *}', '"$(echo ")"; b)"*}']) {
      assert.deepStrictEqual(shell('foo() {', '  case $1 in', `    ${pattern}) echo 1 ;;`, '  esac', '}', 'bar() { :; }'), ['foo 1-5', 'bar 6-6'], pattern);
      assert.deepStrictEqual(shell('foo() case $1 in', `    ${pattern}) echo 1 ;;`, '  esac', 'bar() { :; }'), ['foo 1-3', 'bar 4-4'], pattern);
    }
  });

  it('zsh 的 glob 旗標、always 與行程替換', () => {
    assert.deepStrictEqual(shell('foo() {', '  echo (#i)foo (#a1)b', '}', 'bar() if true; then', '  echo hi', 'fi', 'baz() { :; }'), ['foo 1-3', 'bar 4-6', 'baz 7-7']);
    assert.deepStrictEqual(shell('foo() (#c)', '  echo hi', ')', 'bar() { :; }'), ['foo 1-3', 'bar 4-4']);
    assert.deepStrictEqual(shell('foo() if true; then', '  { echo 1; } always { if true; then echo 2; fi; }', '  echo still', 'fi', 'bar() { :; }'), ['foo 1-4', 'bar 5-5']);
    assert.deepStrictEqual(shell('foo() {', '  for k v (a 1 b 2) { case $k in *}) echo 1 ;; esac; }', '}', 'bar() { :; }'), ['foo 1-3', 'bar 4-4']);
    assert.deepStrictEqual(shell('foo() {', '  diff =(case $1 in *}) echo 1 ;; esac) <(echo 2)', '}', 'bar() { :; }'), ['foo 1-3', 'bar 4-4']);
  });

  it('case 寫到一半', () => {
    assert.deepStrictEqual(shell('case', 'bar() if true; then', '  echo hi', 'fi', 'baz() { :; }'), ['bar 2-4', 'baz 5-5']);
    assert.deepStrictEqual(shell('case $1', 'bar() if true; then', '  echo hi', 'fi', 'baz() { :; }'), ['bar 2-4', 'baz 5-5']);
    assert.deepStrictEqual(shell('foo() {', '  case $1 in', '    a) echo 1 ;;', '} # note)', 'bar() {', '  echo ok', '}'), ['foo 1-4', 'bar 5-7']);
  });

  it('雙引號裡的命令替換少一個括號時，後面的命令替換照樣看得懂', () => {
    assert.deepStrictEqual(shell('foo() {', '  x="$(echo hi"', '}', 'bar() {', '  y="$(echo "}")"', '}', 'baz() {', '  echo ok', '}'), ['foo 1-3', 'bar 4-6', 'baz 7-9']);
  });

  it('多行文字的結尾字有一部分加引號', () => {
    for (const word of ["E'O'F", 'E"O"F', 'E\\OF', '"E"OF', '\\EOF', "'EOF'"]) {
      assert.deepStrictEqual(shell('foo() {', `  cat <<${word}`, '}', 'EOF', '  echo ok', '}', 'bar() { :; }'), ['foo 1-6', 'bar 7-7'], word);
    }
    assert.deepStrictEqual(shell('foo() {', "  cat <<''", '}', '', '  echo ok', '}', 'bar() { :; }'), ['foo 1-6', 'bar 7-7']);
  });

  it('重新導向用變數接檔案編號，不會讓函式提早結束', () => {
    for (const header of ['if [[ a ]] {fd}>/dev/null; then', 'if { true; } {fd}>&1; then', 'if [[ a ]] {fds[0]}</dev/null; then']) {
      assert.deepStrictEqual(shell(`foo() ${header}`, '  echo 1', 'fi', 'bar() { :; }'), ['foo 1-3', 'bar 4-4'], header);
    }
    assert.deepStrictEqual(shell('foo() while [[ a ]] {fd}>/dev/null; do', '  echo 1', 'done', 'bar() { :; }'), ['foo 1-3', 'bar 4-4']);
  });

  it('[[ ]] 在驚嘆號後面換行', () => {
    assert.deepStrictEqual(shell('foo() if true; then', '  [[ !', '     fi == a ]]', '  [[ a && ! # 說明', '     done == a ]]', '  echo still', 'fi', 'bar() { :; }'), ['foo 1-7', 'bar 8-8']);
  });

  it('多行文字的結尾字在雙引號裡有跳脫字元', () => {
    for (const [word, end] of [['"E\\"F"', 'E"F'], ['"E\\\\F"', 'E\\F'], ['"E\\$F"', 'E$F'], ['"E\\aF"', 'E\\aF']]) {
      assert.deepStrictEqual(shell('foo() {', `  cat <<${word}`, '}', end, '  echo ok', '}', 'bar() { :; }'), ['foo 1-6', 'bar 7-7'], word);
    }
  });

  it('zsh 的 elif 接單一指令時，範圍到那一行', () => {
    assert.deepStrictEqual(shell('foo() if [[ a ]] {', '  echo 1', '} elif [[ b ]] echo 2', 'bar() { :; }'), ['foo 1-3', 'bar 4-4']);
    assert.deepStrictEqual(shell('foo() if [[ a ]] {', '  echo 1', '}', 'elif [[ b ]] echo 2', 'bar() { :; }'), ['foo 1-4', 'bar 5-5']);
  });

  it('檔案開頭就是 zsh 的行程替換', () => {
    for (const [text, isList] of [['=(a)', false], [' =(a)', false], ['a=(a)', true]] as const) {
      const commands = new ShellCommands(text);
      commands.open(text.indexOf('('));
      assert.strictEqual(commands.isInList, isList, text);
    }
  });

  it('條件與內容之間有大量註解或空白行時不會變慢', () => {
    const start = performance.now();
    const many = (line: string) => Array.from({ length: 30_000 }, () => line);
    assert.deepStrictEqual(shell('foo() for x', ...many('# cccccc'), 'in a; do echo $x; done', 'bar() { :; }'), ['foo 1-30002', 'bar 30003-30003']);
    assert.deepStrictEqual(shell('foo() if true; then', '[[ a', ...many(''), ']]', 'fi', 'bar() { :; }'), ['foo 1-30004', 'bar 30005-30005']);
    assert.deepStrictEqual(shell('foo() case $1', ...many(''), 'in a) ;; esac', 'bar() { :; }'), ['foo 1-30002', 'bar 30003-30003']);
    assert.ok(performance.now() - start < 2000, `花了 ${Math.round(performance.now() - start)} 毫秒`);
  }).timeout(60_000);
});
