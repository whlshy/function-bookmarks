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
  return WIN ? found.find((f) => /\.(exe|cmd|bat|com)$/i.test(f)) : found[0];
}

function result(r) {
  if (r.error) {
    console.error(r.error.message);
    return 1;
  }
  return r.status ?? 1;
}

function runNode(script, args, env = process.env) {
  return result(spawnSync(process.execPath, [script, ...args], { cwd: ROOT, env, stdio: 'inherit' }));
}

function runNpm(args, env) {
  const npm = process.env.npm_execpath;
  if (npm && fs.existsSync(npm)) {
    return runNode(npm, args, env);
  }
  return runProgram(WIN ? 'npm.cmd' : 'npm', args, env);
}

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

function runProgram(program, args, env = process.env) {
  const options = { cwd: ROOT, env, stdio: 'inherit' };
  if (WIN && /\.(cmd|bat)$/i.test(program)) {
    return result(spawnSync(cmdLine([program, ...args]), { ...options, shell: true }));
  }
  return result(spawnSync(program, args, options));
}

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
    process.exit(runNpm(['run', 'test:integration'], testEnv({ VSCODE_EXECUTABLE: exe, KEEP_EXTENSIONS: '1' }, grep)));
    break;
  }
  case 'pack': {
    console.log(`已打包：${pack()}`);
    break;
  }
  case 'install-cursor': {
    const wanted = process.env.CURSOR_CLI || defaultCursor().cli;
    const cli = resolveProgram(wanted);
    if (!cli) {
      fail(`找不到 Cursor 的命令列工具${wanted ? `：${wanted}` : ''}。請用環境變數 CURSOR_CLI 指定它的路徑。`);
    }
    const out = pack();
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
