import * as fs from 'fs';
import * as path from 'path';
import { runTests } from '@vscode/test-electron';

async function main(): Promise<void> {
  const root = path.resolve(__dirname, '../../..');
  const workspace = path.join(root, 'test', 'fixtures', 'workspace');
  fs.rmSync(path.join(workspace, '.git'), { recursive: true, force: true });
  delete process.env.ELECTRON_RUN_AS_NODE;
  const exe = process.env.VSCODE_EXECUTABLE;
  if (exe && !fs.existsSync(exe)) {
    console.error(`找不到 VSCODE_EXECUTABLE 指定的編輯器：${exe}`);
    process.exit(1);
  }
  const run = (target: string, suite: string) =>
    runTests({
      extensionDevelopmentPath: root,
      extensionTestsPath: path.resolve(__dirname, suite, 'index'),
      launchArgs: [
        target,
        ...(process.env.KEEP_EXTENSIONS ? [] : ['--disable-extensions']),
        '--skip-welcome',
        '--skip-release-notes',
      ],
      ...(exe ? { vscodeExecutablePath: exe } : { version: process.env.VSCODE_VERSION ?? 'stable' }),
    });
  try {
    await run(workspace, 'suite');
    await run(path.join(root, 'test', 'fixtures', 'multi.code-workspace'), 'multi');
  } catch (err) {
    console.error('整合測試失敗', err);
    process.exit(1);
  }
}

void main();
