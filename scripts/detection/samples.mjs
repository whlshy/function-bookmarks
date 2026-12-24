import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fail, moveInto } from './common.mjs';
import { runProgram } from './programs.mjs';

const PLACE = path.join(os.tmpdir(), 'function-bookmarks-samples');

async function fetchSources([repo, tag], extensions) {
  const dir = path.join(PLACE, `${repo}@${tag}`.replace(/[\\/]/g, '-'));
  if (fs.existsSync(dir)) {
    return dir;
  }
  fs.mkdirSync(PLACE, { recursive: true });
  const unfinished = fs.mkdtempSync(`${dir}-`);
  const git = (...args) => runProgram('git', ['-c', 'core.longpaths=true', '-c', 'core.autocrlf=false', '-c', 'advice.detachedHead=false', ...args]);
  try {
    await git('clone', '--quiet', '--depth', '1', '--filter=blob:none', '--no-checkout', '--branch', tag, `https://github.com/${repo}.git`, unfinished);
    await git('-C', unfinished, 'sparse-checkout', 'set', '--no-cone', ...extensions.map((e) => `*${e}`));
    await git('-C', unfinished, 'checkout', '--quiet');
    moveInto(unfinished, dir);
  } catch (err) {
    fs.rmSync(unfinished, { recursive: true, force: true });
    fail(`下載 ${repo} ${tag} 失敗，請確認網路，或用 --dir 指定自己的資料夾。\n${err.stderr ?? err.message}`);
  }
  return dir;
}

export async function downloadedFile({ url, sha256 }) {
  const file = path.join(PLACE, `${sha256.slice(0, 16)}-${path.basename(url)}`);
  if (fs.existsSync(file)) {
    return file;
  }
  fs.mkdirSync(PLACE, { recursive: true });
  const response = await fetch(url).catch((err) => ({ ok: false, status: err.message }));
  if (!response.ok) {
    fail(`下載 ${url} 失敗，請確認網路。\n${response.status}`);
  }
  const content = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(content).digest('hex') !== sha256) {
    fail(`下載的 ${url} 和預期的內容不同，沒有使用。`);
  }
  const unfinished = `${file}.${process.pid}`;
  fs.writeFileSync(unfinished, content);
  moveInto(unfinished, file);
  return file;
}

export async function sampleDirs({ projects, extensions }) {
  const dirs = [];
  for (const project of projects) {
    dirs.push(await fetchSources(project, extensions));
  }
  return dirs;
}
