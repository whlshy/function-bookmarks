import * as assert from 'assert';
import { maskText } from '../../src/detection/mask';
import { Syntax } from '../../src/detection/types';
import { lines } from './helpers';

const crlf = (t: string) => t.replace(/\n/g, '\r\n');

function assertPreservesLayout(input: string, syntax: Syntax): void {
  for (const text of [input, crlf(input)]) {
    const out = maskText(text, syntax);
    assert.strictEqual(out.length, text.length, `${syntax} 長度應一致`);
    assert.strictEqual(
      [...out].every((c, i) => (c === '\n') === (text[i] === '\n') && (c === '\r') === (text[i] === '\r')),
      true,
      `${syntax} 換行位置應一致`,
    );
  }
}

describe('新語言遮罩（maskText）', () => {
  it('Dockerfile：遮蔽 # 註解、非 FROM 續行與多組 heredoc（含 <<- 與引號分隔符），支援 escape 指示', () => {
    const src = lines(
      '# FROM commented:1',
      'FROM node:20 AS app',
      'RUN echo hi \\',
      'FROM fake_cont',
      'RUN <<EOF <<\'EOF2\'',
      'FROM fake1',
      'EOF',
      'FROM fake2',
      'EOF2',
      'RUN <<-TAB',
      '\tFROM fake3',
      '\tTAB',
      'FROM alpine',
    );
    assertPreservesLayout(src, 'dockerfile');
    const out = maskText(src, 'dockerfile');
    assert.ok(!out.includes('commented'));
    assert.ok(!out.includes('fake_cont'));
    assert.ok(!out.includes('fake1'));
    assert.ok(!out.includes('fake2'));
    assert.ok(!out.includes('fake3'));
    assert.ok(out.includes('FROM node:20 AS app'));
    assert.ok(out.includes('FROM alpine'));

    const winEsc = lines('# escape=`', 'FROM `', '  mcr.microsoft.com/windows/nanoserver `', '  AS win', 'RUN echo `', 'FROM fake');
    const winOut = maskText(winEsc, 'dockerfile');
    assert.ok(!winOut.includes('fake'));
    assert.ok(winOut.includes('FROM \\'));
    assert.ok(winOut.includes('AS win'));
  });

  it('Makefile：遮蔽 # 註解（保留 \\#）、非 recipe 續行與 define 本體，保留 recipe 行', () => {
    const src = lines(
      '# fake: dep',
      'CFLAGS = -Wall \\',
      'fake_cont: dep',
      'define BLOCK',
      'fake_define: dep',
      'endef',
      'build: main.c # trailing: fake',
      '\t@echo "ok: #notcomment"',
    );
    assertPreservesLayout(src, 'makefile');
    const out = maskText(src, 'makefile');
    assert.ok(!out.includes('fake:'));
    assert.ok(!out.includes('fake_cont'));
    assert.ok(!out.includes('fake_define'));
    assert.ok(!out.includes('trailing'));
    assert.ok(out.includes('define BLOCK'));
    assert.ok(out.includes('endef'));
    assert.ok(out.includes('build: main.c'));
    assert.ok(out.includes('@echo "ok: #notcomment"'));
  });

  it('Batch：遮蔽 ::、rem、@REM 與 ^ 續行，不誤遮 remove 指令', () => {
    const src = lines(
      ':: :fake1',
      '  rem :fake2',
      '@REM :fake3',
      'echo hi ^',
      ':fake4',
      'remove file.txt',
      ':real_label',
    );
    assertPreservesLayout(src, 'bat');
    const out = maskText(src, 'bat');
    assert.ok(!out.includes('fake1'));
    assert.ok(!out.includes('fake2'));
    assert.ok(!out.includes('fake3'));
    assert.ok(!out.includes('fake4'));
    assert.ok(out.includes('remove file.txt'));
    assert.ok(out.includes(':real_label'));
  });

  it('CMake：遮蔽 #、#[[ ]]、#[=[ ]=]、[[ ]]、[=[ ]=] 與多行雙引號字串', () => {
    const src = lines(
      '# function(fake1)',
      '#[[ function(fake2) ]]',
      '#[==[ macro(fake3) ]==]',
      'set(A [[function(fake4)]])',
      'set(B [=[macro(fake5)]=])',
      'set(C "escaped \\" function(fake6)")',
      'function(real_fn)',
    );
    assertPreservesLayout(src, 'cmake');
    const out = maskText(src, 'cmake');
    for (const f of ['fake1', 'fake2', 'fake3', 'fake4', 'fake5', 'fake6']) {
      assert.ok(!out.includes(f), f);
    }
    assert.ok(out.includes('function(real_fn)'));
  });

  it('Terraform：遮蔽 #、//、/* */、heredoc、雙引號與 ${}／%{} 插值（含 $${ 跳脫）', () => {
    const src = lines(
      '# resource "fake1" "a" {}',
      '// resource "fake2" "b" {}',
      '/* resource "fake3" "c" {} */',
      'a = "x ${var.ok ? "y}" : "${local.z}"} }"',
      'b = "$${not_interp} }"',
      'c = <<-EOF',
      '  resource "fake4" "d" {}',
      '  EOF',
      'resource "aws_s3_bucket" "real" {}',
    );
    assertPreservesLayout(src, 'terraform');
    const out = maskText(src, 'terraform');
    for (const f of ['fake1', 'fake2', 'fake3', 'fake4']) {
      assert.ok(!out.includes(f), f);
    }
    assert.strictEqual((out.split('\n')[3].match(/[{}]/g) ?? []).length, 0);
    assert.strictEqual((out.split('\n')[4].match(/[{}]/g) ?? []).length, 0);
    assert.ok(out.includes('resource'));
  });

  it('Perl：遮蔽 POD、__END__／__DATA__、heredoc、# 註解（保留 $#arr）、q/qq/qw/m/s 與正規表示式大括號', () => {
    const src = lines(
      '=head1 DOC',
      'sub fake_pod {}',
      '=cut',
      'my $idx = $#arr; # sub fake_comment {}',
      'my $a = q{ sub fake_q { } };',
      'my $b = qq( sub fake_qq {} );',
      'my @c = qw[ sub fake_qw ];',
      '$x =~ m{a{1,2} sub fake_m};',
      '$x =~ s{a{1}}{b{2}}g;',
      '$x =~ s/a\\{b/c\\}d/g;',
      '$x =~ /\\{regex\\}/;',
      'my $h = <<\'END\';',
      'sub fake_heredoc {}',
      'END',
      'sub real_sub { return 1; }',
      '__DATA__',
      'sub fake_data {}',
    );
    assertPreservesLayout(src, 'perl');
    const out = maskText(src, 'perl');
    for (const f of ['fake_pod', 'fake_comment', 'fake_q', 'fake_qq', 'fake_qw', 'fake_m', 'fake_heredoc', 'fake_data']) {
      assert.ok(!out.includes(f), f);
    }
    assert.ok(out.includes('$#arr'));
    assert.strictEqual((out.split('\n')[4].match(/[{}]/g) ?? []).length, 0);
    assert.strictEqual((out.split('\n')[7].match(/[{}]/g) ?? []).length, 0);
    assert.strictEqual((out.split('\n')[8].match(/[{}]/g) ?? []).length, 0);
    assert.strictEqual((out.split('\n')[10].match(/[{}]/g) ?? []).length, 0);
    assert.ok(out.includes('sub real_sub { return 1; }'));
  });

  it('Astro：frontmatter 內的字串與註解中的 --- 不提早結束；遮蔽 HTML 與 JSX 註解', () => {
    const src = lines(
      '---',
      "const sep = '---';",
      '// ---',
      'function keepFm() {}',
      '---',
      '<!-- <script>function fake1() {}</script> -->',
      '{/* <script>function fake2() {}</script> */}',
      '<script>function keepScript() {}</script>',
    );
    assertPreservesLayout(src, 'astro');
    const out = maskText(src, 'astro');
    assert.ok(!out.includes('fake1'));
    assert.ok(!out.includes('fake2'));
    assert.ok(out.includes('function keepFm() {}'));
    assert.ok(out.includes('function keepScript() {}'));
    assert.strictEqual(out.split('\n')[1].includes('---'), false);
    assert.strictEqual(out.split('\n')[4].trim(), '---');
  });

  it('Shader 與 Solidity：遮蔽 //、/* */ 與字串（Solidity 單引號字串不跨行卡死）', () => {
    const shaderSrc = 'float4 a = 1; // float4 fake() {}\n/* struct Fake {} */\n"}"\nvoid real() {}';
    assertPreservesLayout(shaderSrc, 'shader');
    const shaderOut = maskText(shaderSrc, 'shader');
    assert.ok(!shaderOut.includes('fake'));
    assert.ok(!shaderOut.includes('Fake'));
    assert.ok(shaderOut.includes('void real() {}'));

    const solSrc = "string s = 'function fake() {';\nstring u = 'unclosed\nfunction real() {}";
    assertPreservesLayout(solSrc, 'solidity');
    const solOut = maskText(solSrc, 'solidity');
    assert.ok(!solOut.includes('fake'));
    assert.ok(solOut.includes('function real() {}'));
  });

  it('大量未閉合插值不會堆疊溢位（Terraform、Astro）', () => {
    const tfUnclosed = Array.from({ length: 3000 }, () => 'a = "${"').join('\n');
    const astroUnclosed = `---\n${Array.from({ length: 3000 }, () => 'const x = `${').join('\n')}\n---\n`;
    assert.doesNotThrow(() => maskText(tfUnclosed, 'terraform'));
    assert.doesNotThrow(() => maskText(astroUnclosed, 'astro'));
  });
});
