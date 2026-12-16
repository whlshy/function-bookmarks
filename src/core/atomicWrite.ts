import * as fs from 'fs/promises';
import * as path from 'path';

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
      if (i >= maxAttempts - 1) {
        throw err;
      }
      const jitter = 0.7 + Math.random() * 0.6;
      const delay = baseDelayMs <= 0 ? 0 : Math.max(1, Math.round(baseDelayMs * (i + 1) * jitter));
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

export async function atomicWriteFile(
  targetPath: string,
  content: string,
  options: AtomicWriteOptions = {},
): Promise<AtomicWriteMode> {
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  const tmp = atomicTempPath(targetPath);
  try {
    await fs.writeFile(tmp, content, 'utf8');
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
  try {
    await renameWithRetry(tmp, targetPath, options.maxAttempts, options.baseDelayMs, options.rename);
    return 'renamed';
  } catch {
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    await fs.writeFile(targetPath, content, 'utf8');
    return 'overwritten';
  }
}
