import { rootFromScriptPath } from './project';
import { run } from './run';

void run(process.argv.slice(2), {
  cwd: process.cwd(),
  root: rootFromScriptPath(process.argv[1]),
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
}).then((code) => {
  process.exitCode = code;
});
