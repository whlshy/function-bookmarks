import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { run } from '../../src/cli/run';
import { DEFAULT_PROJECT_INCLUDE } from '../../src/core/settings';
import { DetectedSymbol } from '../../src/detection/types';
import { parseStore, StoreData } from '../../src/storage/marks';
import { languageForPath, matchesAny } from '../../src/util/paths';
import { detect, lines, outline } from './helpers';
import {
  ASTRO_SAMPLE,
  BAT_SAMPLE,
  CMAKE_SAMPLE,
  DOCKERFILE_SAMPLE,
  GDSCRIPT_SAMPLE,
  GLSL_SAMPLE,
  HLSL_SAMPLE,
  MAKEFILE_SAMPLE,
  PERL_SAMPLE,
  SHADERLAB_SAMPLE,
  SOLIDITY_SAMPLE,
  TERRAFORM_SAMPLE,
} from './newLanguageSamples';

const crlf = (t: string) => t.replace(/\n/g, '\r\n');

function check(sample: string, languageId: string, want: object): void {
  const r = detect(sample, languageId);
  assert.deepStrictEqual(r.errors, [], `${languageId} 規則錯誤`);
  assert.deepStrictEqual(outline(r.symbols), want, languageId);
  assert.deepStrictEqual(outline(detect(crlf(sample), languageId).symbols), want, `${languageId}（CRLF）`);
}

function namesOf(symbols: DetectedSymbol[]): unknown[] {
  return symbols.map((s) => (s.children.length ? { [s.name]: namesOf(s.children) } : s.name));
}

describe('新增 10 組內建語言偵測', () => {
  describe('偵測規則與真實樣本（LF 與 CRLF）', () => {
    it('Dockerfile：AS 別名、映像名稱、--platform、大小寫、續行與 heredoc 排除', () => {
      check(DOCKERFILE_SAMPLE, 'dockerfile', {
        'block deps@4-8': {},
        'block builder@10-28': {},
        'block gcr.io/distroless/nodejs20-debian12:nonroot@30-34': {},
      });
    });

    it('Makefile：目標、define、多目標、樣式規則、雙冒號；排除 .PHONY、變數與目標專屬變數', () => {
      check(MAKEFILE_SAMPLE, 'makefile', {
        'macro PRINT_STEP@12-15': {},
        'macro CHECK_TOOL@17-19': {},
        'function all@21-21': {},
        'function build@25-28': {},
        'function fmt lint@30-31': {},
        'function %.o@33-34': {},
        'function clean@36-37': {},
        'function clean@39-40': {},
      });
    });

    it('Makefile：目標裡頂格的 ifeq／else／endif 不會截斷範圍', () => {
      check(
        lines(
          'build: main.o',
          'ifeq ($(OS),Windows_NT)',
          '\tcl.exe main.c',
          'else',
          '\tcc main.c',
          'endif',
          '\t@echo done',
          '',
          'ifdef DEBUG',
          'debug:',
          '\t./app',
          'endif',
          'else-branch:',
          '\ttrue',
        ),
        'makefile',
        { 'function build@0-6': {}, 'function debug@9-10': {}, 'function else-branch@12-13': {} },
      );
    });

    it('Makefile：空格縮排的變數不是 recipe，不會被前一個目標吃進去', () => {
      check(lines('all: app', '', 'ifeq ($(DEBUG),1)', '  CFLAGS += -g', 'endif', '', 'app:', '\tgcc a.c'), 'makefile', {
        'function all@0-0': {},
        'function app@6-7': {},
      });
    });

    it('Makefile：目標名稱裡的 $(…) 以成對括號判斷', () => {
      check(
        lines('$(subst :, ,$(PATH))', '$(SRCS:.c=.d): %.d: %.c', '\tgcc -MM $<', '$(addprefix out/,$(notdir $(OBJS))): build', '\ttrue', 'a $(B) c: d', '\ttrue'),
        'makefile',
        { 'function $(SRCS:.c=.d)@1-2': {}, 'function $(addprefix out/,$(notdir $(OBJS)))@3-4': {}, 'function a $(B) c@5-6': {} },
      );
    });

    it('Perl：左移運算、比較運算、s{}{} 中間的註解不會吃掉後面的函式；print<<EOF 仍是 heredoc', () => {
      check(
        lines(
          'sub a {',
          '    $line =~ s{foo} # comment }',
          '              {bar}gx;',
          '    my $x = 1<<SHIFT;',
          '    my $y = $x<<SHIFT;',
          '    if (m < 10) { return 1; }',
          '    print<<EOF;',
          'sub fake {',
          'EOF',
          '    print $fh <<EOF;',
          'sub fake2 {',
          'EOF',
          '}',
          'sub b { return 2; }',
        ),
        'perl',
        { 'function a@0-12': {}, 'function b@13-13': {} },
      );
    });

    it('Perl：大量屬性的前置宣告不會卡死', () => {
      const started = Date.now();
      detect(`sub foo ${':a() '.repeat(200)};`, 'perl');
      assert.ok(Date.now() - started < 500, `花了 ${Date.now() - started} 毫秒`);
    });

    it('Astro：frontmatter 的正規表示式含反引號不會讓整份檔案錯亂；data-src 不算外部腳本', () => {
      check(
        lines(
          '---',
          'const strip = (s: string) => s.replace(/`/g, "");',
          'function ok() { return 1; }',
          '---',
          '<!-- <script>function fake() {}</script> -->',
          '<script data-src="x">',
          '  function init() {}',
          '</script>',
        ),
        'astro',
        { 'function strip@1-1': {}, 'function ok@2-2': {}, 'function init@6-6': {} },
      );
    });

    it('Dockerfile：位移運算不是 heredoc', () => {
      check(lines('FROM node:20 AS builder', 'RUN echo $((1<<SHIFT))', 'FROM alpine AS runtime'), 'dockerfile', {
        'block builder@0-1': {},
        'block runtime@2-2': {},
      });
    });

    it('CMake：參數中間的 [[ 不是括號字串', () => {
      check(lines('set(WEIRD foo[[bar)', 'function(after arg)', 'endfunction()'), 'cmake', { 'function after@1-2': {} });
    });

    it('Terraform：大括號前有行內註解', () => {
      check(lines('resource "aws_s3_bucket" "assets" /* note */ {', '  bucket = "demo"', '}'), 'terraform', {
        'block aws_s3_bucket.assets@0-2': {},
      });
    });

    it('Windows 批次檔：:label 範圍到下一個標籤前；排除 ::、rem、@REM 與 ^ 續行', () => {
      check(BAT_SAMPLE, 'bat', {
        'function check_env@13-18': {},
        'function build-all@20-25': {},
        'function run_tests@27-29': {},
        'function deploy.prod@31-34': {},
      });
    });

    it('CMake：function／macro（不分大小寫、巢狀、多行標頭）；排除註解與括號字串', () => {
      check(CMAKE_SAMPLE, 'cmake', {
        'function configure_warnings@23-31': {
          'function inner_helper@24-26': {},
        },
        'macro ADD_MODULE_TEST@33-36': {},
        'function install_artifacts@38-43': {},
      });
    });

    it('Terraform／OpenTofu：依位址命名各頂層區塊，支援 heredoc、${} 與註解', () => {
      const want = {
        'block terraform@4-12': {},
        'block provider.aws@14-16': {},
        'block var.region@18-21': {},
        'block locals@23-26': {},
        'block data.aws_ami.ubuntu@28-31': {},
        'block aws_instance.web@33-44': {},
        'block module.vpc@46-49': {},
        'block output.web_ip@51-53': {},
      };
      for (const lang of ['terraform', 'opentofu']) {
        check(TERRAFORM_SAMPLE, lang, want);
      }
    });

    it('Perl：sub（簽章、原型、屬性、my sub、完整限定名）與 package（分號與區塊寫法）', () => {
      check(PERL_SAMPLE, 'perl', {
        'block App::Core@1-1': {},
        'function parse_line@15-30': {},
        'function legacy_proto@32-35': {},
        'function _cached@37-40': {},
        'block App::Router@42-50': {
          'function dispatch@43-45': {},
          'function App::Router::reset@47-49': {},
        },
      });
    });

    it('Astro：frontmatter 與 <script> 裡的 TypeScript 函式與類別；排除註解、src 與 JSON-LD', () => {
      check(ASTRO_SAMPLE, 'astro', {
        'function normalizeTitle@10-13': {},
        'function filterItems@15-17': {},
        'class PageHelper@19-24': {
          'method formatCount@20-23': {},
        },
        'function hydrateList@37-39': {},
        'function bindEvents@41-46': {},
      });
    });

    it('HLSL：cbuffer、tbuffer、struct、語意與 [numthreads]／[earlydepthstencil] 屬性函式', () => {
      check(HLSL_SAMPLE, 'hlsl', {
        'block PerFrame@3-7': {},
        'block PaletteBuf@9-11': {},
        'class VSInput@13-16': {},
        'class VSOutput@18-21': {},
        'function VSMain@25-30': {},
        'function PSMain@32-37': {},
        'function CSMain@40-44': {},
        'function DepthOnly@46-48': {},
      });
    });

    it('GLSL：uniform／buffer 介面區塊、struct 與函式（含修飾字與多行參數）', () => {
      check(GLSL_SAMPLE, 'glsl', {
        'block CameraData@2-6': {},
        'block ParticleBuffer@8-10': {},
        'class Surface@15-19': {},
        'function fresnel@23-25': {},
        'function shadeSurface@27-34': {},
        'function main@36-42': {},
      });
    });

    it('ShaderLab：Shader、SubShader、Pass 與 CGPROGRAM／HLSLPROGRAM 內的結構、cbuffer 與函式', () => {
      check(SHADERLAB_SAMPLE, 'shaderlab', {
        'block Custom/PBRStandard@1-55': {
          'block SubShader@8-54': {
            'block Pass@14-42': {
              'class AppData@21-24': {},
              'class Varyings@26-29': {},
              'function vert@31-36': {},
              'function frag@38-40': {},
            },
            'block Pass@43-53': {
              'block ShadowParams@46-48': {},
              'function ShadowFrag@49-51': {},
            },
          },
        },
      });
    });

    it('Solidity：contract／interface／library／struct／enum、無本體介面函式、constructor、modifier、event、error、receive／fallback', () => {
      check(SOLIDITY_SAMPLE, 'solidity', {
        'block GlobalUnauthorized@3-3': {},
        'function clampAmount@5-7': {},
        'class IERC20Like@9-16': {
          'block Approval@10-10': {},
          'method totalSupply@11-11': {},
          'method transfer@12-15': {},
        },
        'class MathLib@18-22': {
          'method min@19-21': {},
        },
        'class OwnableBase@24-26': {
          'method onlyOwner@25-25': {},
        },
        'class Treasury@28-72': {
          'class DepositRecord@29-32': {},
          'class State@34-34': {},
          'block Deposited@36-36': {},
          'block InsufficientFunds@37-37': {},
          'method constructor@43-45': {},
          'method onlyOwner@47-50': {},
          'method receive@52-55': {},
          'method fallback@57-59': {},
          'method totalSupply@61-63': {},
          'method transfer@65-71': {},
        },
      });
    });

    it('GDScript：class_name、signal、enum、內部 class、static func、func 與三引號字串', () => {
      check(GDSCRIPT_SAMPLE, 'gdscript', {
        'class PlayerController@0-0': {},
        'block health_changed@3-3': {},
        'block died@4-4': {},
        'class MoveState@6-10': {},
        'class Inventory@17-26': {
          'class SlotKind@18-18': {},
          'method add_item@22-23': {},
          'method empty_capacity@25-26': {},
        },
        'function create_default@28-31': {},
        'function sync_state@33-43': {},
        'function quick_noop@45-45': {},
      });
    });
  });

  describe('不可誤判（呼叫、流程控制、變數指定、註解與字串）', () => {
    it('各語言的非定義語句都不應誤判成符號', () => {
      assert.deepStrictEqual(
        outline(
          detect(
            lines(
              '# FROM nope',
              'ARG FROM=1',
              'ENV FROM=alpine',
              'RUN echo FROM alpine',
              'LABEL from="base"',
            ),
            'dockerfile',
          ).symbols,
        ),
        {},
        'dockerfile',
      );

      assert.deepStrictEqual(
        outline(
          detect(
            lines(
              '.PHONY: build',
              '.SUFFIXES: .c .o',
              'A = 1',
              'B := http://example.com',
              'C ::= a:b',
              'D ?= x:y',
              'E += p:q',
              'target: VAR = 1',
              'target: export VAR := 2',
              'target: private override VAR += 3',
              'ifeq ($(A),1:2)',
              '$(info status: ok)',
              'endif',
            ),
            'makefile',
          ).symbols,
        ),
        {},
        'makefile',
      );

      assert.deepStrictEqual(
        outline(
          detect(
            lines(
              ':: :nope1',
              'rem :nope2',
              '@REM :nope3',
              'call :sub',
              'goto :sub',
              'set x=:val',
              'echo C:\\temp',
              ':',
              ': spaced',
            ),
            'bat',
          ).symbols,
        ),
        {},
        'bat',
      );

      assert.deepStrictEqual(
        outline(
          detect(
            lines(
              'if(WIN32)',
              '  message(STATUS "function(nope)")',
              'endif()',
              'set(function_var 1)',
              'my_function(a b)',
              'my_macro(c d)',
            ),
            'cmake',
          ).symbols,
        ),
        {},
        'cmake',
      );

      assert.deepStrictEqual(
        outline(
          detect(
            lines(
              'x = "resource \\"a\\" \\"b\\" {}"',
              'resource = "not_a_block"',
              'variable = 123',
              'provider = aws.west',
            ),
            'terraform',
          ).symbols,
        ),
        {},
        'terraform',
      );

      assert.deepStrictEqual(
        outline(
          detect(
            lines(
              'my $cb = sub { return 1; };',
              'my $cb2 = sub ($x) { return $x; };',
              'sub forward_decl;',
              'sub forward_proto ($$);',
              'my $sub = 1;',
              'my %h = (sub => 1, package => 2, m => 3, s => 4);',
            ),
            'perl',
          ).symbols,
        ),
        {},
        'perl',
      );

      assert.deepStrictEqual(
        outline(
          detect(
            lines(
              '---',
              'if (ok) { run(); }',
              'const x = 1;',
              '---',
              '<div>function notInScript() {}</div>',
              '<script src="./a.js">function ignoredSrc() {}</script>',
            ),
            'astro',
          ).symbols,
        ),
        {},
        'astro',
      );

      assert.deepStrictEqual(
        outline(
          detect(
            lines(
              'float4 proto(float x);',
              'struct Forward;',
              'float4 color = tex2D(s, uv);',
              'if (a) { b(); }',
              'else if (c) { d(); }',
              'for (int i = 0; i < 4; i++) { step(); }',
              'while (ok) { break; }',
              '#define MAKE(x) { x(); }',
            ),
            'hlsl',
          ).symbols,
        ),
        {},
        'hlsl',
      );

      assert.deepStrictEqual(
        outline(
          detect(
            lines(
              'uniform mat4 uModel;',
              'layout(location = 0) in vec3 aPos;',
              'vec3 proto(vec3 v);',
              'if (ok) { discard; }',
            ),
            'glsl',
          ).symbols,
        ),
        {},
        'glsl',
      );

      assert.deepStrictEqual(
        outline(
          detect(
            lines(
              'uint256 x = foo(1);',
              'function (uint) external returns (uint) cb;',
              'if (x > 0) { x = 1; }',
              'emit Transfer(a, b, 1);',
              'revert CustomErr(1);',
              'receive();',
              'fallback();',
            ),
            'solidity',
          ).symbols,
        ),
        {},
        'solidity',
      );

      assert.deepStrictEqual(
        outline(
          detect(
            lines(
              'var f = func(x): return x',
              'if true:',
              '\tfoo()',
              'for i in range(3):',
              '\tbar(i)',
              'enum { A, B }',
              '# func commented():',
            ),
            'gdscript',
          ).symbols,
        ),
        {},
        'gdscript',
      );
    });
  });

  describe('test/fixtures/workspace/langs 測試檔驗證', () => {
    it('所有新增範例檔的偵測結果與整合測試預期一致', () => {
      const langsDir = path.join(__dirname, '../../../test/fixtures/workspace/langs');
      const cases: [string, unknown[]][] = [
        ['Dockerfile', ['builder', 'gcr.io/distroless/nodejs20-debian12']],
        ['Makefile', ['BANNER', 'all', 'build', '%.o', 'clean']],
        ['build.bat', ['init', 'build']],
        ['CMakeLists.txt', ['configure_target', 'add_unit_test']],
        ['main.tf', ['terraform', 'provider.aws', 'var.region', 'data.aws_ami.ubuntu', 'aws_instance.web', 'module.vpc', 'locals', 'output.instance_id']],
        ['script.pl', ['App::Worker', 'run', { 'App::Helper': ['format_item'] }]],
        ['Page.astro', ['formatTitle', { PageModel: ['render'] }, 'mountPage']],
        ['lighting.hlsl', ['FrameData', 'VSOut', 'CSMain', 'PSMain']],
        ['post.frag', ['CameraUBO', 'Material', 'tonemap', 'main']],
        ['Unlit.shader', [{ 'Custom/UnlitTint': [{ SubShader: [{ Pass: ['v2f', 'vert', 'frag'] }] }] }]],
        ['Vault.sol', [{ IVault: ['deposit'] }, { Vault: ['Entry', 'Status', 'Deposited', 'ZeroAmount', 'constructor', 'nonZero', 'receive', 'deposit'] }]],
        ['player.gd', ['Player', 'health_changed', 'State', { Stats: ['reset'] }, 'create_default', '_ready']],
      ];
      for (const [file, want] of cases) {
        const lang = languageForPath(file);
        assert.ok(lang, `${file} 應可由檔名判斷語言`);
        const content = fs.readFileSync(path.join(langsDir, file), 'utf8');
        const r = detect(content, lang);
        assert.deepStrictEqual(r.errors, [], `${file} 不應有規則錯誤`);
        assert.deepStrictEqual(namesOf(r.symbols), want, file);
      }
    });
  });

  describe('路徑與檔名判斷（languageForPath 與 DEFAULT_PROJECT_INCLUDE）', () => {
    it('每個副檔名與檔名皆正確對應語言', () => {
      const cases: [string, string | undefined][] = [
        ['Dockerfile', 'dockerfile'],
        ['Containerfile', 'dockerfile'],
        ['docker/Dockerfile.prod', 'dockerfile'],
        ['docker/Containerfile.dev', 'dockerfile'],
        ['app.dockerfile', 'dockerfile'],
        ['app.containerfile', 'dockerfile'],
        ['Dockerfile.md', 'markdown'],
        ['Makefile', 'makefile'],
        ['makefile', 'makefile'],
        ['GNUmakefile', 'makefile'],
        ['build/Makefile.linux', 'makefile'],
        ['rules.mk', 'makefile'],
        ['common.mak', 'makefile'],
        ['Makefile.md', 'markdown'],
        ['scripts/build.bat', 'bat'],
        ['scripts/setup.cmd', 'bat'],
        ['CMakeLists.txt', 'cmake'],
        ['cmake/FindFoo.cmake', 'cmake'],
        ['infra/main.tf', 'terraform'],
        ['infra/main.tofu', 'opentofu'],
        ['infra/prod.tfvars', undefined],
        ['bin/run.pl', 'perl'],
        ['lib/App/Core.pm', 'perl'],
        ['src/pages/index.astro', 'astro'],
        ['shaders/lit.hlsl', 'hlsl'],
        ['shaders/common.hlsli', 'hlsl'],
        ['shaders/effect.fx', 'hlsl'],
        ['shaders/effect.fxh', 'hlsl'],
        ['shaders/main.glsl', 'glsl'],
        ['shaders/mesh.vert', 'glsl'],
        ['shaders/mesh.frag', 'glsl'],
        ['shaders/mesh.geom', 'glsl'],
        ['shaders/sim.comp', 'glsl'],
        ['shaders/patch.tesc', 'glsl'],
        ['shaders/patch.tese', 'glsl'],
        ['shaders/Unlit.shader', 'shaderlab'],
        ['contracts/Token.sol', 'solidity'],
        ['scripts/player.gd', 'gdscript'],
      ];
      for (const [p, want] of cases) {
        assert.strictEqual(languageForPath(p), want, p);
        if (want) {
          assert.ok(matchesAny([DEFAULT_PROJECT_INCLUDE], p), `DEFAULT_PROJECT_INCLUDE 應涵蓋 ${p}`);
        }
      }
    });
  });

  describe('CLI：functions 與 add 支援所有新語言', () => {
    let root: string;

    const write = (rel: string, text: string) => {
      const p = path.join(root, ...rel.split('/'));
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, text);
    };
    const read = (rel: string) => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');
    const store = (): StoreData => parseStore(read('.vscode/function-bookmarks.json'))!;

    async function ok(...argv: string[]): Promise<string> {
      let out = '';
      let err = '';
      const code = await run(argv, { cwd: root, out: (t) => (out += `${t}\n`), err: (t) => (err += `${t}\n`) });
      assert.strictEqual(code, 0, `${argv.join(' ')}\n${err}`);
      return out;
    }

    beforeEach(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-newlangs-cli-'));
      write('.git/HEAD', 'ref: refs/heads/main\n');
    });

    afterEach(() => {
      fs.rmSync(root, { recursive: true, force: true });
    });

    it('每種新語言皆可用 functions 列出並以 add 檔案#名稱 加入書籤', async () => {
      const targets: { file: string; content: string; symPath: string; kind: string }[] = [
        { file: 'Dockerfile', content: DOCKERFILE_SAMPLE, symPath: 'builder', kind: 'block' },
        { file: 'Makefile', content: MAKEFILE_SAMPLE, symPath: 'build', kind: 'function' },
        { file: 'scripts/deploy.bat', content: BAT_SAMPLE, symPath: 'build-all', kind: 'function' },
        { file: 'CMakeLists.txt', content: CMAKE_SAMPLE, symPath: 'configure_warnings', kind: 'function' },
        { file: 'infra/main.tf', content: TERRAFORM_SAMPLE, symPath: 'aws_instance.web', kind: 'block' },
        { file: 'lib/core.pl', content: PERL_SAMPLE, symPath: 'App::Router.dispatch', kind: 'function' },
        { file: 'src/Page.astro', content: ASTRO_SAMPLE, symPath: 'PageHelper.formatCount', kind: 'method' },
        { file: 'shaders/light.hlsl', content: HLSL_SAMPLE, symPath: 'PSMain', kind: 'function' },
        { file: 'shaders/post.frag', content: GLSL_SAMPLE, symPath: 'shadeSurface', kind: 'function' },
        { file: 'shaders/Unlit.shader', content: SHADERLAB_SAMPLE, symPath: 'Custom/PBRStandard.SubShader.Pass.frag', kind: 'function' },
        { file: 'contracts/Treasury.sol', content: SOLIDITY_SAMPLE, symPath: 'Treasury.transfer', kind: 'method' },
        { file: 'scripts/player.gd', content: GDSCRIPT_SAMPLE, symPath: 'Inventory.add_item', kind: 'method' },
      ];

      for (const t of targets) {
        write(t.file, `${t.content}\n`);
        const fns = await ok('functions', t.file);
        assert.ok(fns.includes(`${t.kind} ${t.symPath}`), `${t.file} 應列出 ${t.kind} ${t.symPath}\n${fns}`);
        await ok('add', `${t.file}#${t.symPath}`);
      }

      const saved = store().symbols.map((s) => `${s.file}#${s.path}:${s.kind}`).sort();
      const expected = targets.map((t) => `${t.file}#${t.symPath}:${t.kind}`).sort();
      assert.deepStrictEqual(saved, expected);
    });
  });

  describe('效能與未閉合內容防回溯', () => {
    function repeatToLines(sample: string, targetLines: number): string {
      const count = Math.max(1, Math.ceil(targetLines / sample.split('\n').length));
      return Array(count).fill(sample).join('\n');
    }

    it('約 5,000 行檔案在合理時間內完成偵測', () => {
      const samples: [string, string][] = [
        ['dockerfile', DOCKERFILE_SAMPLE],
        ['makefile', MAKEFILE_SAMPLE],
        ['bat', BAT_SAMPLE],
        ['cmake', CMAKE_SAMPLE],
        ['terraform', TERRAFORM_SAMPLE],
        ['perl', PERL_SAMPLE],
        ['astro', ASTRO_SAMPLE],
        ['hlsl', HLSL_SAMPLE],
        ['glsl', GLSL_SAMPLE],
        ['shaderlab', SHADERLAB_SAMPLE],
        ['solidity', SOLIDITY_SAMPLE],
        ['gdscript', GDSCRIPT_SAMPLE],
      ];
      for (const [lang, sample] of samples) {
        const big = repeatToLines(sample, 5000);
        const t0 = Date.now();
        const r = detect(big, lang);
        const ms = Date.now() - t0;
        assert.deepStrictEqual(r.errors, [], `${lang} 不應有規則錯誤`);
        assert.ok(r.symbols.length > 0, `${lang} 應有偵測結果`);
        assert.ok(ms < 2000, `${lang} 5000 行耗時過長：${ms}ms`);
      }
    });

    it('長檔案含未閉合字串、括號或 heredoc 不會卡死或變慢', () => {
      const pad = (line: string, n = 4000) => Array(n).fill(line).join('\n');
      const cases: [string, string][] = [
        ['dockerfile', `FROM node:20 AS a\nRUN <<UNCLOSED\n${pad('FROM fake_line_inside_unclosed_heredoc')}`],
        ['makefile', `define UNCLOSED\n${pad('a b c d e f g h i j k l m n o p q r s t u v w x y z')}`],
        ['bat', `:start\necho hello ^\n${pad('echo ' + 'a '.repeat(40))}`],
        ['cmake', `set(X [==[\n${pad('function(unclosed_bracket_arg')}`],
        ['terraform', `resource "a" "b" {\n  x = "unclosed ${pad('foo bar baz', 2000)}`],
        ['perl', `sub a (\n${pad('  $arg,', 3000)}\nmy $x = q{ ${pad('unclosed', 1000)}`],
        ['astro', `---\nconst s = \`unclosed\n${pad('function fake() {}', 3000)}`],
        ['hlsl', `float4 f(\n${pad('float a,', 3000)}`],
        ['glsl', `vec4 f(\n${pad('vec4 a,', 3000)}`],
        ['shaderlab', `Shader "Unclosed" {\nSubShader {\nPass {\nCGPROGRAM\n${pad('float4 x = 1;', 3000)}`],
        ['solidity', `contract C {\n  string s = "unclosed\n${pad('  function f(', 3000)}`],
        ['gdscript', `func start():\n\tvar s = """\n${pad('\tfunc fake():', 3000)}`],
      ];
      for (const [lang, text] of cases) {
        const t0 = Date.now();
        const r = detect(text, lang);
        const ms = Date.now() - t0;
        assert.deepStrictEqual(r.errors, [], `${lang} 不應有規則錯誤`);
        assert.ok(ms < 2000, `${lang} 未閉合長檔耗時過長：${ms}ms`);
      }
    });
  });
});
