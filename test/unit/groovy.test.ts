import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { run } from '../../src/cli/run';
import { DEFAULT_PROJECT_INCLUDE } from '../../src/core/settings';
import { maskText } from '../../src/detection/mask';
import { parseStore, StoreData } from '../../src/storage/marks';
import { languageForPath, matchesAny } from '../../src/util/paths';
import { detect, lines, outline, ranges } from './helpers';

const crlf = (t: string) => t.replace(/\n/g, '\r\n');

const GROOVY_SAMPLE = lines(
  '#!/usr/bin/env groovy',
  'package com.example',
  '',
  '@interface Audit {}',
  '',
  'interface Runner {',
  '    default String label() {',
  "        return 'runner'",
  '    }',
  '}',
  '',
  'trait Loggable {',
  '    def log(String msg) {',
  '        println "msg: ${msg}"',
  '    }',
  '}',
  '',
  'enum StageKind { BUILD, DEPLOY }',
  '',
  '@CompileStatic',
  'public class DeployService implements Runner, Loggable {',
  '    DeployService(String env) {',
  '        this.env = env',
  '    }',
  '',
  '    @Override',
  '    Map<String, List<String>> findAll(',
  '            int page,',
  '            int size) throws IOException {',
  '        if (page < 0) {',
  '            return [:]',
  '        }',
  '        return [:]',
  '    }',
  '',
  '    static buildName(String raw) {',
  '        return raw.replaceAll(/\\{[^}]+\\}/, "")',
  '    }',
  '',
  '    abstract void hook()',
  '}',
  '',
  '@NonCPS',
  'def call(Map config = [:]) {',
  '    return config',
  '}',
  '',
  'String formatEnv(String name) {',
  '    return name.toUpperCase()',
  '}',
  '',
  'static helperTop(x) {',
  '    return x',
  '}',
  '',
  'def toSlug = { String s ->',
  "    s.toLowerCase().replace(' ', '-')",
  '}',
  '',
  'Closure<Integer> add = { int a, int b ->',
  '    a + b',
  '}',
);

const JENKINSFILE_SAMPLE = lines(
  'pipeline {',
  '    agent any',
  '    stages {',
  "        stage('Build App') {",
  '            steps {',
  "                node('linux') {",
  "                    dir('sub') {",
  "                        withCredentials([string(credentialsId: 'tok', variable: 'TOK')]) {",
  '                            timeout(time: 1) {',
  '                                retry(3) {',
  "                                    sh 'make'",
  '                                }',
  '                            }',
  '                        }',
  '                    }',
  '                }',
  '            }',
  '        }',
  '        stage("Test & Lint") {',
  '            parallel {',
  "                stage('Unit Tests') {",
  '                    steps {',
  '                        script {',
  "                            if (env.RUN == '1') {",
  "                                echo 'ok'",
  '                            } else if (env.RUN == "2") {',
  "                                echo 'two'",
  '                            }',
  '                        }',
  '                    }',
  '                }',
  "                stage('Check v1.2') {",
  '                    steps {',
  "                        echo 'lint'",
  '                    }',
  '                }',
  '            }',
  '        }',
  '        stage("Deploy ${env.ENV_NAME}") {',
  '            stages {',
  "                stage(\"Don't Fail\") {",
  '                    steps {',
  "                        echo 'deploy'",
  '                    }',
  '                }',
  '            }',
  '        }',
  '    }',
  '}',
  '',
  'def notifySlack(String msg) {',
  '    echo msg',
  '}',
);

describe('Groovy 與 Jenkinsfile', () => {
  describe('maskText（groovy）', () => {
    it('長度與換行位置不變（LF 與 CRLF）', () => {
      const src = lines(
        '#!/usr/bin/env groovy',
        'def a = "hi ${x}" // comment',
        '/* block',
        ' */ def b = /a\\/b/',
      );
      for (const input of [src, crlf(src)]) {
        const out = maskText(input, 'groovy');
        assert.strictEqual(out.length, input.length);
        assert.strictEqual(
          [...out].every((c, i) => (c === '\n') === (input[i] === '\n') && (c === '\r') === (input[i] === '\r')),
          true,
        );
      }
    });

    it('遮蔽單行註解、不巢狀的區塊註解與檔案開頭 shebang', () => {
      const src = lines(
        '#!/usr/bin/env groovy def fakeShebang() {}',
        'def realA() {} // def fakeLine() {}',
        '/* /* inner */ def realAfterBlock() {}',
        'def hashVal = "#notComment"',
      );
      const out = maskText(src, 'groovy');
      assert.ok(!out.includes('fakeShebang'));
      assert.ok(!out.includes('fakeLine'));
      assert.ok(out.includes('def realA() {}'));
      assert.ok(out.includes('def realAfterBlock() {}'), '/* */ 不巢狀，遇到第一個 */ 就結束');
    });

    it('單引號視為字串（不是字元），支援跳脫', () => {
      const src = "def s = 'def fake() { \\'still string\\' }'; def real() {}";
      const out = maskText(src, 'groovy');
      assert.ok(!out.includes('fake'));
      assert.ok(!out.includes('still string'));
      assert.ok(out.includes('def real() {}'));
    });

    it('雙引號 GString 支援 ${...} 插值（含巢狀字串、大括號與跳脫）', () => {
      const src = lines(
        'def a = "x { ${flag ? "y}" : \'z}\'} def fake1() {}"',
        'def b = "escaped \\${notInterp} \\" def fake2() {}"',
        'def real() {}',
      );
      const out = maskText(src, 'groovy');
      assert.ok(!out.includes('fake1'));
      assert.ok(!out.includes('fake2'));
      assert.ok(out.includes('def real() {}'));
      assert.strictEqual((out.split('\n')[0].match(/[{}]/g) ?? []).length, 0);
    });

    it("三引號 ''' 與 \"\"\" 多行字串支援跳脫與 GString 插值", () => {
      const src = lines(
        "def s1 = '''",
        "\\''' def fake1() {}",
        "'''",
        'def real1() {}',
        "def s2 = '''tail \\\\'''",
        'def real2() {}',
        'def s3 = """',
        '${map["}"]} \\""" def fake3() {}',
        '"""',
        'def real3() {}',
      );
      const out = maskText(src, 'groovy');
      assert.ok(!out.includes('fake1'));
      assert.ok(!out.includes('fake3'));
      assert.ok(out.includes('def real1() {}'));
      assert.ok(out.includes('def real2() {}'));
      assert.ok(out.includes('def real3() {}'));
    });

    it('斜線字串 /…/ 與除號能分辨，並支援 \\/ 跳脫與 ${} 插值', () => {
      const src = lines(
        'def r1 = /\\{[a-z}]+\\/def fake1() {}/',
        'def r2 = s =~ /foo ${a / b} def fake2() {}/',
        'def r3 = ~/bar{1,2}/',
        'def n1 = a / b / c',
        'def n2 = (a + b) / (c + d) / 2',
        'def n3 = 10 / 2 / 5',
        'def keep = x',
        '  / y',
        'def real() {}',
      );
      const out = maskText(src, 'groovy');
      assert.ok(!out.includes('fake1'));
      assert.ok(!out.includes('fake2'));
      assert.strictEqual((out.split('\n')[0].match(/[{}]/g) ?? []).length, 0);
      assert.strictEqual((out.split('\n')[2].match(/[{}]/g) ?? []).length, 0);
      assert.ok(out.includes('a / b / c'));
      assert.ok(out.includes('(a + b) / (c + d) / 2'));
      assert.ok(out.includes('10 / 2 / 5'));
      assert.ok(out.includes('def real() {}'));
    });

    it('$/…/$ 多行字串支援 $$、$/ 跳脫與 ${} 插值，反斜線不是跳脫字元', () => {
      const src = lines(
        'def d1 = $/',
        '  $/$ still inside ${x ? "/$" : "ok"}',
        '  def fake1() {}',
        '  $$/$',
        'def real1() {}',
        'def d2 = $/path\\/$',
        'def real2() {}',
      );
      const out = maskText(src, 'groovy');
      assert.ok(!out.includes('fake1'));
      assert.ok(out.includes('def real1() {}'));
      assert.ok(out.includes('def real2() {}'));
    });

    it('大量未閉合的 "${" 不會堆疊溢位', () => {
      const text = Array.from({ length: 3000 }, () => 'def x = "${"').join('\n');
      assert.doesNotThrow(() => maskText(text, 'groovy'));
    });
  });

  describe('偵測規則（groovy）', () => {
    it('型別、方法、建構子、頂層函式、def call 與閉包（LF 與 CRLF）', () => {
      const want = {
        'class Audit@3-3': {},
        'class Runner@5-9': { 'method label@6-8': {} },
        'class Loggable@11-15': { 'method log@12-14': {} },
        'class StageKind@17-17': {},
        'class DeployService@20-40': {
          'method DeployService@21-23': {},
          'method findAll@26-33': {},
          'method buildName@35-37': {},
        },
        'function call@43-45': {},
        'function formatEnv@47-49': {},
        'function helperTop@51-53': {},
        'function toSlug@55-57': {},
        'function add@59-61': {},
      };
      const r = detect(GROOVY_SAMPLE, 'groovy');
      assert.deepStrictEqual(r.errors, []);
      assert.deepStrictEqual(outline(r.symbols), want);
      assert.deepStrictEqual(outline(detect(crlf(GROOVY_SAMPLE), 'groovy').symbols), want, 'CRLF');
    });

    it('Jenkinsfile 的 stage（單雙引號、空白、句點、${} 原文、parallel 與巢狀 stages）', () => {
      const want = {
        'block Build App@3-17': {},
        'block Test & Lint@18-37': {
          'block Unit Tests@20-30': {},
          'block Check v1.2@31-35': {},
        },
        'block Deploy ${env.ENV_NAME}@38-46': {
          "block Don't Fail@40-44": {},
        },
        'function notifySlack@50-52': {},
      };
      const r = detect(JENKINSFILE_SAMPLE, 'groovy');
      assert.deepStrictEqual(r.errors, []);
      assert.deepStrictEqual(outline(r.symbols), want);
      assert.deepStrictEqual(outline(detect(crlf(JENKINSFILE_SAMPLE), 'groovy').symbols), want, 'CRLF');
      assert.strictEqual(r.symbols[1].children[0].path, 'Test & Lint.Unit Tests');
      assert.strictEqual(r.symbols[1].children[1].path, 'Test & Lint.Check v1.2');
      assert.strictEqual(r.symbols[2].path, 'Deploy ${env.ENV_NAME}');
      assert.strictEqual(r.symbols[2].children[0].path, "Deploy ${env.ENV_NAME}.Don't Fail");
    });

    it('不會誤判 DSL 區塊、流程控制、new、return、Gradle task、缺少本體的宣告與註解／字串內的假定義', () => {
      const src = lines(
        "node('linux') {",
        '    steps {',
        '        script {',
        "            dir('src') {",
        "                withCredentials([usernamePassword(credentialsId: 'id')]) {",
        '                    timeout(time: 1) {',
        '                        retry(3) {',
        '                            if (a) {',
        '                                foo()',
        '                            } else if (b) {',
        '                                bar()',
        '                            }',
        '                            for (x in list) {',
        '                                println x',
        '                            }',
        '                            while (cond) {',
        '                                break',
        '                            }',
        '                            switch (val) {',
        '                                case 1: break',
        '                            }',
        '                            try {',
        '                                risky()',
        '                            } catch (Exception e) {',
        '                                throw e',
        '                            }',
        '                            synchronized (lock) {',
        '                                work()',
        '                            }',
        '                            return foo(1)',
        '                            def obj = new Runnable() {',
        '                            }',
        '                        }',
        '                    }',
        '                }',
        '            }',
        '        }',
        '    }',
        '}',
        'task build {',
        "    doLast { println 'ok' }",
        '}',
        'task copyFiles(type: Copy) {',
        "    from 'a'",
        '}',
        "tasks.register('check') {",
        '}',
        'String noBody(int x)',
        'if (ok) {',
        '    println 1',
        '}',
        "// stage('Commented') {}",
        '/* def inBlock() {} */',
        'def s = """',
        "stage('InString') {}",
        'def inGString() {}',
        '"""',
        'def p = /def inSlashy() {}/',
        'def d = $/def inDollar() {}/$',
      );
      const r = detect(src, 'groovy');
      assert.deepStrictEqual(r.errors, []);
      assert.deepStrictEqual(outline(r.symbols), {});
    });

    it('很長的 Groovy 檔案也很快', () => {
      const big = Array(300).fill(`${GROOVY_SAMPLE}\n${JENKINSFILE_SAMPLE}`).join('\n');
      const t0 = Date.now();
      detect(big, 'groovy');
      assert.ok(Date.now() - t0 < 2000, `groovy ${Date.now() - t0}ms`);
    });
  });

  describe('路徑與檔名判斷', () => {
    it('languageForPath 辨識 Groovy 副檔名與 Jenkinsfile 檔名／樣式', () => {
      for (const p of [
        'vars/deploy.groovy',
        'script.gvy',
        'build.gradle',
        'ci.jenkinsfile',
        'main.nf',
        'Jenkinsfile',
        'Jenkinsfile.prod',
        'sub/Jenkinsfile',
        'sub/Jenkinsfile.staging',
        'sub\\Jenkinsfile-ci',
        'JENKINSFILE',
        'jenkinsfile.dev',
      ]) {
        assert.strictEqual(languageForPath(p), 'groovy', p);
      }
      assert.strictEqual(languageForPath('Jenkinsfile.md'), 'markdown');
      assert.strictEqual(languageForPath('myJenkinsfile'), undefined);
      assert.strictEqual(languageForPath('dir/Jenkinsfile/readme.txt'), undefined);
    });

    it('DEFAULT_PROJECT_INCLUDE 涵蓋 Groovy 副檔名與 Jenkinsfile*', () => {
      for (const rel of [
        'vars/deploy.groovy',
        'a.gvy',
        'build.gradle',
        'ci.jenkinsfile',
        'main.nf',
        'Jenkinsfile',
        'Jenkinsfile.prod',
        'sub/Jenkinsfile',
        'sub/Jenkinsfile.staging',
      ]) {
        assert.ok(matchesAny([DEFAULT_PROJECT_INCLUDE], rel), rel);
      }
      assert.ok(!matchesAny([DEFAULT_PROJECT_INCLUDE], 'LICENSE'));
      assert.ok(!matchesAny([DEFAULT_PROJECT_INCLUDE], 'myJenkinsfile'));
    });
  });

  describe('CLI 支援 Groovy 與 Jenkinsfile', () => {
    let root: string;

    const write = (rel: string, text: string) => {
      const p = path.join(root, ...rel.split('/'));
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, text);
    };
    const read = (rel: string) => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');
    const store = (): StoreData => parseStore(read('.vscode/function-bookmarks.json'))!;

    async function fb(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
      let out = '';
      let err = '';
      const code = await run(argv, { cwd: root, out: (t) => (out += `${t}\n`), err: (t) => (err += `${t}\n`) });
      return { code, out, err };
    }

    async function ok(...argv: string[]): Promise<string> {
      const r = await fb(...argv);
      assert.strictEqual(r.code, 0, `${argv.join(' ')}\n${r.err}`);
      return r.out;
    }

    beforeEach(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-groovy-cli-'));
      write('.git/HEAD', 'ref: refs/heads/main\n');
      write('vars/buildApp.groovy', `${GROOVY_SAMPLE}\n`);
      write('Jenkinsfile', `${JENKINSFILE_SAMPLE}\n`);
      write('ci/Jenkinsfile.prod', `${JENKINSFILE_SAMPLE}\n`);
    });

    afterEach(() => {
      fs.rmSync(root, { recursive: true, force: true });
    });

    it('functions 與 add：Groovy 檔的類別方法與頂層函式', async () => {
      const fns = await ok('functions', 'vars/buildApp.groovy');
      assert.ok(fns.includes('class DeployService'), fns);
      assert.ok(fns.includes('method DeployService.findAll'), fns);
      assert.ok(fns.includes('function call'), fns);
      assert.ok(fns.includes('function toSlug'), fns);

      await ok('add', 'vars/buildApp.groovy#DeployService.findAll', '--label', '查詢');
      await ok('add', 'vars/buildApp.groovy#call', '--number', '1');
      assert.deepStrictEqual(
        store().symbols.map((s) => `${s.file}#${s.path}:${s.kind}`).sort(),
        ['vars/buildApp.groovy#DeployService.findAll:method', 'vars/buildApp.groovy#call:function'],
      );
      assert.ok((await ok('show', '1')).includes('def call(Map config = [:])'));
    });

    it('functions 與 add：Jenkinsfile 與 Jenkinsfile.prod 的含空白、句點、${} 巢狀 stage 路徑', async () => {
      const fns = await ok('functions', 'Jenkinsfile');
      assert.ok(fns.includes('block Build App'), fns);
      assert.ok(fns.includes('block Test & Lint.Unit Tests'), fns);
      assert.ok(fns.includes('block Test & Lint.Check v1.2'), fns);
      assert.ok(fns.includes('block Deploy ${env.ENV_NAME}'), fns);

      await ok('add', 'Jenkinsfile#Test & Lint.Unit Tests', '--label', '單元測試');
      await ok('add', 'Jenkinsfile#Test & Lint.Check v1.2');
      await ok('add', 'Jenkinsfile#Deploy ${env.ENV_NAME}');
      await ok('add', 'ci/Jenkinsfile.prod#Build App');

      const paths = store().symbols.map((s) => `${s.file}#${s.path}:${s.kind}`).sort();
      assert.deepStrictEqual(paths, [
        'Jenkinsfile#Deploy ${env.ENV_NAME}:block',
        'Jenkinsfile#Test & Lint.Check v1.2:block',
        'Jenkinsfile#Test & Lint.Unit Tests:block',
        'ci/Jenkinsfile.prod#Build App:block',
      ]);

      const shown = await ok('show', 'Jenkinsfile#Test & Lint.Unit Tests');
      assert.ok(shown.includes('單元測試'), shown);
      assert.ok(shown.includes("stage('Unit Tests')"), shown);
    });
  });
});

describe('Groovy 的建構子與有引號的方法', () => {
  it('enum 最後一個常數後面沒有分號時，常數不算在建構子裡', () => {
    assert.deepStrictEqual(
      ranges('groovy', 'enum Status {', '  OK,', '  ERROR', '  Status() {', '  }', '  String', '  label() {', '  }', '}', 'class A {', '  A', '  copy() {', '  }', '}'),
      ['Status 1-9', 'Status.Status 4-5', 'Status.label 6-8', 'A 10-14', 'A.copy 11-13'],
    );
  });

  it('有修飾字的 def "…"() 也列得出來', () => {
    assert.deepStrictEqual(ranges('groovy', 'class ASpec {', '  public def "a b"() {', '  }', '  private static void "c d"() {', '  }', '}'), ['ASpec 1-6', 'ASpec.a b 2-3', 'ASpec.c d 4-5']);
  });
});
