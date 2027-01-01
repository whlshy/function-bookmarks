import * as fs from 'fs/promises';
import * as path from 'path';
import { pathExists } from '../util/nodeFiles';

let tempSeq = 0;

export function atomicTempPath(targetPath: string): string {
  return `${targetPath}.${process.pid}.${++tempSeq}.tmp`;
}

export function isAtomicTempPath(filePath: string, targetRelativePath: string): boolean {
  const normFile = filePath.replace(/\\/g, '/');
  const normTarget = targetRelativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const f = process.platform === 'win32' ? normFile.toLowerCase() : normFile;
  const t = process.platform === 'win32' ? normTarget.toLowerCase() : normTarget;
  if (!f.endsWith('.tmp')) {
    return false;
  }
  const needle = `${t}.`;
  let tail: string | undefined;
  if (f.startsWith(needle)) {
    tail = f.slice(needle.length);
  } else {
    const idx = f.lastIndexOf(`/${needle}`);
    if (idx !== -1) {
      tail = f.slice(idx + needle.length + 1);
    }
  }
  return tail !== undefined && tail.length > 4 && !tail.includes('/');
}

const RENAME_REFUSED = new Set(['EPERM', 'EACCES', 'EBUSY', 'EEXIST', 'EXDEV', 'EINVAL', 'ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'UNKNOWN']);
const MAY_RECOVER = new Set(['EPERM', 'EACCES', 'EBUSY', 'UNKNOWN']);

export type AtomicWriteMode = 'renamed' | 'overwritten';

export interface AtomicWriteOptions {
  rename?: (from: string, to: string) => Promise<void>;
  maxAttempts?: number;
  baseDelayMs?: number;
}

export async function renameWithRetry(
  from: string,
  to: string,
  maxAttempts = 10,
  baseDelayMs = 40,
  renameFn: (src: string, dest: string) => Promise<void> = (src, dest) => fs.rename(src, dest),
): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await renameFn(from, to);
      return;
    } catch (err) {
      if (i >= maxAttempts - 1 || !MAY_RECOVER.has((err as NodeJS.ErrnoException)?.code ?? '')) {
        throw err;
      }
      const jitter = 0.7 + Math.random() * 0.6;
      const delay = baseDelayMs <= 0 ? 0 : Math.max(1, Math.round(baseDelayMs * (i + 1) * jitter));
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

async function resolveWriteTarget(targetPath: string): Promise<string> {
  try {
    const st = await fs.lstat(targetPath);
    if (!st.isSymbolicLink()) {
      return targetPath;
    }
  } catch {
    return targetPath;
  }
  try {
    return await fs.realpath(targetPath);
  } catch {
    const link = await fs.readlink(targetPath);
    return path.resolve(path.dirname(targetPath), link);
  }
}

export async function atomicWriteFile(
  targetPath: string,
  content: string,
  options: AtomicWriteOptions = {},
): Promise<AtomicWriteMode> {
  const dest = await resolveWriteTarget(targetPath);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  const tmp = atomicTempPath(dest);
  try {
    await fs.writeFile(tmp, content, 'utf8');
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
  try {
    await renameWithRetry(tmp, dest, options.maxAttempts, options.baseDelayMs, options.rename);
    return 'renamed';
  } catch (err) {
    const canOverwrite = RENAME_REFUSED.has((err as NodeJS.ErrnoException)?.code ?? '') && (await pathExists(tmp));
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    if (!canOverwrite) {
      throw err;
    }
    await fs.writeFile(dest, content, 'utf8');
    return 'overwritten';
  }
}
