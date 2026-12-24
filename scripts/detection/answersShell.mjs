import * as fs from 'fs';
import * as path from 'path';
import { MAX_FILE_BYTES, walk } from './common.mjs';
import { findProgram, inParallel, outputLines, runProgram, windowsPaths } from './programs.mjs';

const SHELL_LINE_RE = /^#! ?\/(?:usr\/)?bin\/(?:env )?(?:ba|da)?sh\b/;
const FUNCTION_RE = /(?:^|[;&{(]|\b(?:then|else|do)) *(?:function )?([^\s;&(){}]+) \(\) *$/gm;
const HEREDOC_RE = /<<(-?)\s*(?:'([^']+)'|"([^"]+)"|\\?([^\s;|&()<>'"\d][^\s;|&()<>'"]*))(?=[\s;|&)<>]|$)/y;
const PARALLEL = 6;

function isShellScript(file) {
  if (file.endsWith('.sh')) {
    return true;
  }
  if (path.extname(file)) {
    return false;
  }
  const head = Buffer.alloc(40);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, head, 0, head.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  return SHELL_LINE_RE.test(head.toString('latin1'));
}

function readableScripts(dirs) {
  const found = [];
  for (const dir of dirs) {
    for (const file of walk(dir)) {
      try {
        if (isShellScript(file)) {
          found.push(file);
        }
      } catch {
        continue;
      }
    }
  }
  return found;
}

function heredocsIn(line, state) {
  const found = [];
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\' && state.quote !== "'") {
      i++;
    } else if (state.quote) {
      state.quote = ch === state.quote ? '' : state.quote;
    } else if (ch === '"' || ch === "'") {
      state.quote = ch;
    } else if (ch === '#' && /^$|[\s;]/.test(line[i - 1] ?? '')) {
      break;
    } else if (line.startsWith('<<<', i)) {
      i += 2;
    } else if (line.startsWith('<<', i)) {
      HEREDOC_RE.lastIndex = i;
      const m = HEREDOC_RE.exec(line);
      if (m) {
        found.push({ word: m[2] ?? m[3] ?? m[4], stripsTabs: m[1] === '-' });
        i = HEREDOC_RE.lastIndex - 1;
      }
    }
  }
  return found;
}

export function withoutHeredocs(printed) {
  const kept = [];
  const state = { quote: '' };
  let waiting = [];
  for (const line of printed.split(/\r?\n/)) {
    if (waiting.length) {
      const [{ word, stripsTabs }] = waiting;
      waiting = (stripsTabs ? line.replace(/^\t+/, '') : line) === word ? waiting.slice(1) : waiting;
      continue;
    }
    kept.push(state.quote ? '' : line);
    waiting = heredocsIn(line, state);
  }
  return kept.join('\n');
}

function commandsOutside(printed) {
  const topLevel = withoutHeredocs(printed).split('\n').filter((line) => /^[^\s{}()]/.test(line));
  return topLevel.length > 1;
}

async function isComplete(program, script, options = []) {
  try {
    await runProgram(program, [...options, '-n'], { input: script, timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

async function holdsMore(program, script) {
  const { stdout } = await runProgram(program, ['--pretty-print'], { input: script, timeout: 10_000 });
  return commandsOutside(stdout);
}

async function answersFor(program, file) {
  if (fs.statSync(file).size > MAX_FILE_BYTES) {
    return { file, skipped: '檔案太大' };
  }
  const parsed = await runProgram(program, ['--pretty-print', file], { timeout: 10_000 }).catch(() => undefined);
  if (!parsed || /line \d+: /.test(parsed.stderr)) {
    return { file, skipped: 'bash 無法解析' };
  }
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/);
  const names = [...withoutHeredocs(parsed.stdout).matchAll(FUNCTION_RE)].map((m) => m[1]);
  const rangeProblem = async ({ name, startLine, endLine }) => {
    const from = (end) => `${lines.slice(startLine, end).join('\n')}\n`;
    if (!(await isComplete(program, from(endLine + 1)))) {
      return `${name} 的結尾太早，第 ${startLine + 1} 到 ${endLine + 1} 行不是完整的函式`;
    }
    if (await holdsMore(program, from(endLine + 1))) {
      return `${name} 的結尾太晚，第 ${startLine + 1} 到 ${endLine + 1} 行還有其他指令`;
    }
    return endLine > startLine && (await isComplete(program, from(endLine))) ? `${name} 的結尾太晚，到第 ${endLine} 行就完整了` : undefined;
  };
  return { file, text, languageId: 'shellscript', answers: names.map((name) => ({ name })), isName: () => false, rangeProblem };
}

export const shell = {
  id: 'shell',
  label: 'Shell',
  needs: 'bash 5 以上（Windows 用 Git 附的 bash）',
  find: () => findProgram('bash', ['--pretty-print', '--version']),
  defaultDirs: async (program) => {
    const places = ['/usr/bin', '/usr/share', '/usr/lib', '/etc', '/mingw64/bin', '/mingw64/libexec', '/mingw64/share'];
    const { stdout } = await runProgram(program, ['-c', `for d in ${places.join(' ')}; do [ -d "$d" ] && echo "$d"; done; true`]);
    return windowsPaths(outputLines(stdout));
  },
  sampleFiles: async (program) => readableScripts(await shell.defaultDirs(program)),
  async *answers(program, dirs) {
    yield* inParallel(readableScripts(dirs), PARALLEL, (file) => answersFor(program, file));
  },
  isValid: (program, text) => isComplete(program, text.replace(/\r\n/g, '\n'), ['-O', 'extglob']),
};
