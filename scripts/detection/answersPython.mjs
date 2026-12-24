import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { filesUnder, MAX_FILE_BYTES } from './common.mjs';
import { findProgram, outputLines, runProgram } from './programs.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'python_answers.py');

export const python = {
  id: 'python',
  label: 'Python',
  needs: 'Python 3.8 以上',
  find: () => findProgram('python', ['-c', 'import ast, sys; sys.exit(sys.version_info < (3, 8))']),
  defaultDirs: async (program) => outputLines((await runProgram(program, ['-c', 'import sysconfig; print(sysconfig.get_paths()["stdlib"])'])).stdout),
  sampleFiles: async (program) => filesUnder(await python.defaultDirs(program), (file) => file.endsWith('.py')),
  answersInFolder: (program, dir) => python.answers(program, [dir]),
  async *answers(program, dirs) {
    const { stdout } = await runProgram(program, ['-I', SCRIPT, String(MAX_FILE_BYTES), ...dirs]);
    for (const line of stdout.split('\n').filter(Boolean)) {
      const { file, found, skipped } = JSON.parse(line);
      if (skipped) {
        yield { file, skipped };
        continue;
      }
      const text = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
      yield { file, text, languageId: 'python', answers: found.map(([name, startLine, endLine]) => ({ name, line: startLine, endLine })), isName: () => false };
    }
  },
};
