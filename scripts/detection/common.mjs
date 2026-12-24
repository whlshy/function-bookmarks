import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import { createRequire } from 'module';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { parseArgs } from 'util';
import * as esbuild from 'esbuild';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const OUT = path.join(ROOT, 'out', 'tools');
export const MAX_FILE_BYTES = 300_000;
const SKIPPED_DIRS = ['.git', '.vscode-test', 'out', '__pycache__'];

export function fail(message) {
  console.error(message);
  process.exit(1);
}

export function readArgs(usage, args, options = {}) {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: { ...options, help: { type: 'boolean', short: 'h' } } });
  } catch (err) {
    fail(`看不懂的參數：${err.message.split('. ')[0]}\n\n${usage}`);
  }
  if (parsed.values.help) {
    console.log(usage);
    process.exit(0);
  }
  return parsed;
}

export function wholeNumber(name, text, least) {
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < least) {
    fail(`--${name} 要是 ${least} 以上的整數。`);
  }
  return value;
}

export function existingDirs(dirs) {
  const full = dirs.map((d) => path.resolve(d));
  const missing = full.filter((d) => !fs.existsSync(d));
  if (missing.length) {
    fail(`找不到資料夾：${missing.join('、')}`);
  }
  return full;
}

export function moveInto(unfinished, target) {
  try {
    fs.renameSync(unfinished, target);
  } catch (err) {
    if (!fs.existsSync(target)) {
      throw err;
    }
    fs.rmSync(unfinished, { recursive: true, force: true });
  }
}

export function loadEngine(root, name) {
  fs.mkdirSync(OUT, { recursive: true });
  const { outputFiles } = esbuild.buildSync({
    stdin: {
      contents: `
        export { detectSymbols } from './src/detection/engine';
        export { BUILTIN_RULES, LANGUAGES } from './src/detection/languages';
        export { languageForPath } from './src/util/paths';`,
      resolveDir: root,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    logLevel: 'error',
    nodePaths: [path.join(ROOT, 'node_modules')],
  });
  const file = path.join(OUT, `${name}-${createHash('sha256').update(outputFiles[0].contents).digest('hex').slice(0, 16)}.cjs`);
  if (!fs.existsSync(file)) {
    const unfinished = `${file}.${process.pid}`;
    fs.writeFileSync(unfinished, outputFiles[0].contents);
    moveInto(unfinished, file);
  }
  return { ...createRequire(import.meta.url)(file), file };
}

export function latestTag() {
  try {
    return execFileSync('git', ['describe', '--tags', '--abbrev=0'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return fail('找不到已發布的版本標籤。先執行 git fetch --tags，或用 --ref 指定要比較的版本。');
  }
}

export function checkout(ref) {
  let commit;
  try {
    commit = execFileSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    fail(`找不到版本 ${ref}。用 git tag 看有哪些版本，或直接給 commit。`);
  }
  const dir = path.join(OUT, `src-${commit.slice(0, 12)}`);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(OUT, { recursive: true });
    const unfinished = fs.mkdtempSync(`${dir}-`);
    execFileSync('git', ['archive', '--format=tar', '-o', path.join(unfinished, 'source.tar'), commit, 'src'], { cwd: ROOT });
    execFileSync('tar', ['-xf', 'source.tar'], { cwd: unfinished });
    fs.rmSync(path.join(unfinished, 'source.tar'));
    moveInto(unfinished, dir);
  }
  return dir;
}

function entriesOf(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'EACCES' || err.code === 'EPERM') {
      return [];
    }
    throw err;
  }
}

export function* walk(dir) {
  for (const e of entriesOf(dir)) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!SKIPPED_DIRS.includes(e.name)) {
        yield* walk(full);
      }
    } else if (e.isFile()) {
      yield full;
    }
  }
}

export function filesUnder(dirs, isWanted) {
  return dirs.flatMap((dir) => [...walk(dir)].filter(isWanted));
}

export function shownPath(file) {
  const inside = path.relative(ROOT, file);
  return inside.startsWith('..') || path.isAbsolute(inside) ? file : inside;
}
