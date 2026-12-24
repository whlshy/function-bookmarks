import { execFile, execFileSync } from 'child_process';
import * as path from 'path';
import { promisify } from 'util';

const run = promisify(execFile);
const MAX_OUTPUT = 512 * 1024 * 1024;
const MAX_RUN_MS = 10 * 60_000;
const NOT_INHERITED = ['PERL5LIB', 'PERLLIB', 'PERL5OPT', 'PERL5DB', 'PYTHONPATH', 'PYTHONSTARTUP', 'BASH_ENV', 'ENV'];

function cleanEnvironment() {
  const env = { ...process.env, LC_ALL: 'C' };
  for (const name of Object.keys(env)) {
    if (NOT_INHERITED.includes(name.toUpperCase())) {
      delete env[name];
    }
  }
  return env;
}

export function runProgram(program, args, { input, ...options } = {}) {
  const running = run(program, args, { encoding: 'utf8', maxBuffer: MAX_OUTPUT, timeout: MAX_RUN_MS, windowsHide: true, env: cleanEnvironment(), ...options });
  if (input !== undefined) {
    running.child.stdin.on('error', () => undefined);
    running.child.stdin.end(input);
  }
  return running;
}

export function outputLines(stdout) {
  return stdout.split(/\r?\n/).filter(Boolean);
}

function gitProgram(name) {
  if (process.platform !== 'win32') {
    return name;
  }
  try {
    const libexec = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim();
    return path.resolve(libexec, '..', '..', '..', 'usr', 'bin', `${name}.exe`);
  } catch {
    return undefined;
  }
}

export async function findProgram(name, args) {
  const candidates = name === 'python' ? ['python', 'python3'] : [gitProgram(name)];
  for (const program of candidates.filter(Boolean)) {
    try {
      await runProgram(program, args, { timeout: 30_000 });
      return program;
    } catch {
      continue;
    }
  }
  return undefined;
}

export async function windowsPaths(paths) {
  if (process.platform !== 'win32' || !paths.length) {
    return paths;
  }
  return outputLines((await runProgram(gitProgram('cygpath'), ['-m', '-f', '-'], { input: paths.join('\n') })).stdout);
}

export async function* inParallel(items, count, work) {
  for (let i = 0; i < items.length; i += count) {
    yield* await Promise.all(items.slice(i, i + count).map(work));
  }
}
