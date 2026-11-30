// 本機開發用的指令（Windows、macOS、Linux 都能用，不需要另外裝套件）：
//
//   npm run test:vscode [-- 關鍵字]   在最低支援版本 VS Code 1.90 跑整合測試（第一次會下載，之後用 .vscode-test 的快取）
//   npm run test:cursor [-- 關鍵字]   在本機安裝的 Cursor 跑整合測試（Cursor 會停在登入畫面，不用登入，測試照常跑完）
//   npm run vsix                      打包成 out/vsix/function-bookmarks-<版本>.vsix
//   npm run install:cursor            打包後裝進本機的 Cursor（同版號也會先移除再安裝）
//
// 「關鍵字」只跑名稱含有它的測試（等同 MOCHA_GREP）。
// 找不到 Cursor 時，用環境變數 CURSOR_EXE（主程式）、CURSOR_CLI（命令列工具）指定位置；
// Linux 沒有固定的安裝位置，跑 test:cursor 一定要設 CURSOR_EXE。

import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const EXTENSION_ID = `${pkg.publisher}.${pkg.name}`;
const WIN = process.platform === 'win32';

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** Cursor 的預設安裝位置；沒有固定位置的情況回傳 undefined。 */
function defaultCursor() {
  if (WIN) {
    const local = process.env.LOCALAPPDATA;
    if (!local) {
      return {};
    }
    return {
      exe: path.join(local, 'Programs', 'cursor', 'Cursor.exe'),
      cli: path.join(local, 'Programs', 'cursor', 'resources', 'app', 'bin', 'cursor.cmd'),
    };
  }
  if (process.platform === 'darwin') {
    return {
      exe: '/Applications/Cursor.app/Contents/MacOS/Cursor',
      cli: '/Applications/Cursor.app/Contents/Resources/app/bin/cursor',
    };
  }
  return { cli: 'cursor' };
}

/** 把程式名稱或路徑換成存在的絕對路徑：只有名稱時從 PATH 找；找不到回傳 undefined。 */
function resolveProgram(nameOrPath) {
  if (!nameOrPath) {
    return undefined;
  }
  if (path.isAbsolute(nameOrPath) || /[\\/]/.test(nameOrPath)) {
    const abs = path.resolve(ROOT, nameOrPath);
    return fs.existsSync(abs) ? abs : undefined;
  }
  const r = spawnSync(WIN ? 'where' : 'which', [nameOrPath], { encoding: 'utf8' });
  const found = r.status === 0 ? r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [];
  // Windows 的 where 也會列出沒有副檔名的 sh 腳本（例如 bin\cursor），那種檔案 Windows 執行不了
  return WIN ? found.find((f) => /\.(exe|cmd|bat|com)$/i.test(f)) : found[0];
}

/** 回報子程式的結果：啟動不了（例如找不到程式）時把原因印出來。 */
function result(r) {
  if (r.error) {
    console.error(r.error.message);
    return 1;
  }
  return r.status ?? 1;
}

/** 用目前這個 Node 執行 JS 檔，不經過 shell。 */
function runNode(script, args, env = process.env) {
  return result(spawnSync(process.execPath, [script, ...args], { cwd: ROOT, env, stdio: 'inherit' }));
}

/** 執行 npm 指令：從 npm run 啟動時有 npm_execpath，直接用 Node 執行 npm 本身，不經過 shell。 */
function runNpm(args, env) {
  const npm = process.env.npm_execpath;
  if (npm && fs.existsSync(npm)) {
    return runNode(npm, args, env);
  }
  return runProgram(WIN ? 'npm.cmd' : 'npm', args, env);
}

/**
 * Windows 的 .cmd 只能透過 cmd.exe 執行，要自己組命令列：
 * 含空白或 cmd 特殊字元的參數加上雙引號；雙引號、% 與換行在 cmd 裡沒辦法安全表示，直接拒絕。
 */
function cmdLine(parts) {
  return parts
    .map((a) => {
      if (/["%\r\n]/.test(a)) {
        fail(`這個參數含有 Windows 命令列無法安全處理的字元（"、% 或換行）：${a}`);
      }
      return a === '' || /[\s&()^|<>;,=!]/.test(a) ? `"${a}"` : a;
    })
    .join(' ');
}

/** 執行外部程式並直接顯示輸出；Windows 的 .cmd／.bat 透過 cmd.exe，其他都不經過 shell。 */
function runProgram(program, args, env = process.env) {
  const options = { cwd: ROOT, env, stdio: 'inherit' };
  if (WIN && /\.(cmd|bat)$/i.test(program)) {
    return result(spawnSync(cmdLine([program, ...args]), { ...options, shell: true }));
  }
  return result(spawnSync(program, args, options));
}

/** 整合測試的環境變數：去掉會讓編輯器以 Node 模式啟動的 ELECTRON_RUN_AS_NODE，並帶入關鍵字。 */
function testEnv(extra, grep) {
  const env = { ...process.env, ...extra };
  delete env.ELECTRON_RUN_AS_NODE;
  if (grep) {
    env.MOCHA_GREP = grep;
  }
  return env;
}

function pack() {
  const out = path.join(ROOT, 'out', 'vsix', `${pkg.name}-${pkg.version}.vsix`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const vsce = path.join(ROOT, 'node_modules', '@vscode', 'vsce', 'vsce');
  if (!fs.existsSync(vsce)) {
    fail('找不到打包工具 vsce，請先執行 npm install');
  }
  if (runNode(vsce, ['package', '--no-dependencies', '-o', out]) !== 0) {
    fail('打包失敗');
  }
  return out;
}

const [task, ...rest] = process.argv.slice(2);
const grep = rest.join(' ').trim() || undefined;

switch (task) {
  case 'test-vscode': {
    const env = testEnv({ VSCODE_VERSION: '1.90.0' }, grep);
    delete env.VSCODE_EXECUTABLE;
    process.exit(runNpm(['run', 'test:integration'], env));
    break;
  }
  case 'test-cursor': {
    const wanted = process.env.CURSOR_EXE || defaultCursor().exe;
    const exe = resolveProgram(wanted);
    if (!exe) {
      fail(`找不到 Cursor 主程式${wanted ? `：${wanted}` : ''}。請用環境變數 CURSOR_EXE 指定 Cursor 主程式的路徑。`);
    }
    // KEEP_EXTENSIONS：Cursor 的登入依賴內建擴充，不能停用擴充
    process.exit(runNpm(['run', 'test:integration'], testEnv({ VSCODE_EXECUTABLE: exe, KEEP_EXTENSIONS: '1' }, grep)));
    break;
  }
  case 'pack': {
    console.log(`已打包：${pack()}`);
    break;
  }
  case 'install-cursor': {
    // 先確認找得到 Cursor 的命令列工具，再花時間打包
    const wanted = process.env.CURSOR_CLI || defaultCursor().cli;
    const cli = resolveProgram(wanted);
    if (!cli) {
      fail(`找不到 Cursor 的命令列工具${wanted ? `：${wanted}` : ''}。請用環境變數 CURSOR_CLI 指定它的路徑。`);
    }
    const out = pack();
    // 同版號直接安裝會被當成已安裝而略過，所以先移除；還沒裝過時移除失敗不影響
    runProgram(cli, ['--uninstall-extension', EXTENSION_ID]);
    if (runProgram(cli, ['--install-extension', out]) !== 0) {
      fail('安裝失敗');
    }
    console.log(`已裝進 Cursor：${EXTENSION_ID}@${pkg.version}。完全關閉 Cursor 再開啟，才會換成新版。`);
    break;
  }
  default:
    fail('用法：node scripts/dev.mjs <test-vscode | test-cursor | pack | install-cursor> [關鍵字]');
}
