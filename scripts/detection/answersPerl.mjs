import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { findProgram, inParallel, outputLines, runProgram, windowsPaths } from './programs.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'perl_answers.pl');
const LIST_LIBRARY = 'use Config; use File::Find; find({ no_chdir => 1, wanted => sub { print "$_\\n" if /\\.p[lm]$/ && -f } }, grep { -d } map { $Config{$_} } qw(privlibexp archlibexp vendorlibexp vendorarchexp))';
const RUN_BY_PERL_RE = /^(?:BEGIN|END|INIT|CHECK|UNITCHECK|__ANON__.*)$/;
const PARALLEL = 6;

function declaredNear(lines, name, startLine) {
  const declares = new RegExp(`\\bsub\\s+(?:\\w+(?:::|'))*${name.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'u');
  return lines.slice(0, startLine + 1).reverse().slice(0, 40).some((line) => declares.test(line));
}

function isDeletedLater(text, name) {
  return [...text.matchAll(/\bdelete\b[^;]*;/g)].some(([statement]) => statement.split(/\W+/).includes(name));
}

async function answersFor(program, perlPath, file, options = {}) {
  const { stdout } = await runProgram(program, [SCRIPT, perlPath], { timeout: 30_000, ...options }).catch(() => ({ stdout: '' }));
  const lines = outputLines(stdout);
  if (lines.pop() !== 'loaded') {
    return { file, skipped: '無法單獨載入' };
  }
  const text = fs.readFileSync(file, 'latin1');
  const source = text.split('\n');
  const rows = lines.map((line) => line.split('\t'));
  const definedNames = new Set(rows.filter(([kind]) => kind === 'defined').map(([, name]) => name));
  const answers = rows
    .filter(([kind]) => kind === 'sub')
    .map(([, name, start, end]) => ({ name: name.split('::').pop(), startLine: Number(start), endLine: Number(end) - 1 }))
    .filter(({ name, startLine }) => !RUN_BY_PERL_RE.test(name) && declaredNear(source, name, startLine))
    .map(({ name, endLine }) => ({ name, endLine }));
  const isName = ({ ruleId, name }) => ruleId === 'perl-package' || definedNames.has(name.split('::').pop()) || RUN_BY_PERL_RE.test(name) || isDeletedLater(text, name);
  return { file, text, languageId: 'perl', answers, isName };
}

async function libraryPaths(program) {
  return [...new Set(outputLines((await runProgram(program, ['-e', LIST_LIBRARY])).stdout))];
}

export const perl = {
  id: 'perl',
  label: 'Perl',
  needs: 'Perl 5',
  find: () => findProgram('perl', ['-e', '1']),
  onlyOwnLibrary: '核對 Perl 時會真的載入檔案，所以只用 Perl 內建的程式庫，不能指定資料夾',
  defaultDirs: async () => [],
  answersInFolder: (program, dir) => inParallel(fs.readdirSync(dir), PARALLEL, (name) => answersFor(program, `./${name}`, path.join(dir, name), { cwd: dir })),
  sampleFiles: async (program) => windowsPaths(await libraryPaths(program)),
  async *answers(program) {
    const perlPaths = await libraryPaths(program);
    const files = await windowsPaths(perlPaths);
    yield* inParallel(files.map((file, i) => ({ file, perlPath: perlPaths[i] })), PARALLEL, ({ file, perlPath }) => answersFor(program, perlPath, file));
  },
};
