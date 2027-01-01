import * as fs from 'fs/promises';
import * as path from 'path';
import { readUnlessAway } from '../core/folderAway';
import { isNotFound } from '../util/fsErrors';
import { pathExists, readTextFile, readTextIfExists } from '../util/nodeFiles';

export interface BranchState {
  name?: string;
  id: string;
  busy: boolean;
  gitDir: string;
}

export function parseHead(content: string): { name?: string; commit?: string } {
  const s = content.trim();
  const m = /^ref:\s*refs\/heads\/(.+)$/.exec(s);
  if (m) {
    return { name: m[1].trim() };
  }
  if (/^[0-9a-f]{7,64}$/i.test(s)) {
    return { commit: s.toLowerCase() };
  }
  return {};
}

export function parseGitFile(content: string, dir: string): string | undefined {
  const m = /^gitdir:\s*(.+)$/m.exec(content.trim());
  return m ? path.resolve(dir, m[1].trim()) : undefined;
}

export function parseHeadName(content: string): string | undefined {
  const m = /^refs\/heads\/(.+)$/.exec(content.trim());
  return m ? m[1].trim() : undefined;
}

export async function findGitDir(dir: string): Promise<string | undefined> {
  let cur = path.resolve(dir);
  for (;;) {
    const dotGit = path.join(cur, '.git');
    try {
      const st = await fs.stat(dotGit);
      if (st.isDirectory()) {
        return dotGit;
      }
      if (st.isFile()) {
        const target = parseGitFile((await readTextIfExists(dotGit)) ?? '', cur);
        if (target) {
          return target;
        }
      }
    } catch {
    }
    const parent = path.dirname(cur);
    if (parent === cur) {
      return undefined;
    }
    cur = parent;
  }
}

export async function readBranch(gitDir: string): Promise<BranchState | undefined> {
  const head = await readTextIfExists(path.join(gitDir, 'HEAD'));
  if (head === undefined) {
    return undefined;
  }
  const parsed = parseHead(head);
  let name = parsed.name;
  if (!name) {
    for (const d of ['rebase-merge', 'rebase-apply']) {
      const hn = await readTextIfExists(path.join(gitDir, d, 'head-name'));
      if (hn) {
        name = parseHeadName(hn);
        if (name) {
          break;
        }
      }
    }
  }
  const busy = await pathExists(path.join(gitDir, 'index.lock'));
  return { name, id: name ?? `@${parsed.commit ?? 'unknown'}`, busy, gitDir };
}

export function parsePackedRefs(content: string): string[] {
  const out: string[] = [];
  for (const line of content.split(/\r?\n/)) {
    const m = /^[0-9a-f]{7,64}\s+refs\/heads\/(.+)$/i.exec(line.trim());
    if (m) {
      out.push(m[1]);
    }
  }
  return out;
}

async function readUnlessMissing<T>(read: () => Promise<T>, gitDir: string): Promise<T | undefined> {
  try {
    return await readUnlessAway(read, () => pathExists(gitDir), `${gitDir} is unavailable`);
  } catch (err) {
    if (isNotFound(err)) {
      return undefined;
    }
    throw err;
  }
}

async function listRefDir(dir: string, gitDir: string, prefix: string, out: Set<string>): Promise<void> {
  const entries = (await readUnlessMissing(() => fs.readdir(dir, { withFileTypes: true }), gitDir)) ?? [];
  for (const e of entries) {
    const name = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) {
      await listRefDir(path.join(dir, e.name), gitDir, name, out);
    } else if (e.isFile()) {
      out.add(name);
    }
  }
}

export async function listBranches(gitDir: string): Promise<string[]> {
  const readText = (file: string, dir: string) => readUnlessMissing(() => readTextFile(path.join(dir, file)), dir);
  const common = (await readText('commondir', gitDir))?.trim();
  const base = common ? path.resolve(gitDir, common) : gitDir;
  const out = new Set<string>();
  await listRefDir(path.join(base, 'refs', 'heads'), base, '', out);
  parsePackedRefs((await readText('packed-refs', base)) ?? '').forEach((b) => out.add(b));
  return [...out].sort();
}

export function parseGitConfig(content: string): Map<string, string> {
  const out = new Map<string, string>();
  let section = '';
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) {
      continue;
    }
    const sec = /^\[\s*([^\s\]"]+)(?:\s+"([^"]*)")?\s*\]$/.exec(line);
    if (sec) {
      section = sec[2] !== undefined ? `${sec[1].toLowerCase()}.${sec[2]}` : sec[1].toLowerCase();
      continue;
    }
    const kv = /^([A-Za-z][\w-]*)\s*(?:=\s*(.*))?$/.exec(line);
    if (kv && section) {
      let v = (kv[2] ?? 'true').trim();
      if (/^".*"$/.test(v)) {
        v = v.slice(1, -1);
      }
      out.set(`${section}.${kv[1].toLowerCase()}`, v);
    }
  }
  return out;
}

async function commonDir(gitDir: string): Promise<string> {
  const common = (await readTextIfExists(path.join(gitDir, 'commondir')))?.trim();
  return common ? path.resolve(gitDir, common) : gitDir;
}

export async function readHeadCommit(gitDir: string): Promise<string | undefined> {
  const head = parseHead((await readTextIfExists(path.join(gitDir, 'HEAD'))) ?? '');
  if (head.commit) {
    return head.commit;
  }
  if (!head.name) {
    return undefined;
  }
  const base = await commonDir(gitDir);
  const loose = (await readTextIfExists(path.join(base, 'refs', 'heads', ...head.name.split('/'))))?.trim();
  if (loose && /^[0-9a-f]{7,64}$/i.test(loose)) {
    return loose.toLowerCase();
  }
  for (const line of ((await readTextIfExists(path.join(base, 'packed-refs'))) ?? '').split(/\r?\n/)) {
    const m = /^([0-9a-f]{7,64})\s+refs\/heads\/(.+)$/i.exec(line.trim());
    if (m && m[2] === head.name) {
      return m[1].toLowerCase();
    }
  }
  return undefined;
}

export async function readRemoteUrl(gitDir: string): Promise<string | undefined> {
  const cfg = parseGitConfig((await readTextIfExists(path.join(await commonDir(gitDir), 'config'))) ?? '');
  if (cfg.has('remote.origin.url')) {
    return cfg.get('remote.origin.url');
  }
  for (const [k, v] of cfg) {
    if (/^remote\..+\.url$/.test(k)) {
      return v;
    }
  }
  return undefined;
}

export async function readUserName(gitDir: string | undefined, home: string): Promise<string | undefined> {
  if (gitDir) {
    const local = parseGitConfig((await readTextIfExists(path.join(await commonDir(gitDir), 'config'))) ?? '').get('user.name');
    if (local) {
      return local;
    }
  }
  for (const f of [path.join(home, '.gitconfig'), path.join(home, '.config', 'git', 'config')]) {
    const v = parseGitConfig((await readTextIfExists(f)) ?? '').get('user.name');
    if (v) {
      return v;
    }
  }
  return undefined;
}
