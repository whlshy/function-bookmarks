import * as crypto from 'crypto';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { pathExists, readTextIfExists } from '../util/nodeFiles';

export class FileLockTimeoutError extends Error {
  constructor(readonly targetPath: string) {
    super(`Timed out waiting for file lock on ${targetPath}`);
    this.name = 'FileLockTimeoutError';
  }
}

export interface FileLockOptions {
  timeoutMs?: number;
  staleMs?: number;
  onTimeout?: 'throw' | 'proceed';
  lockDir?: string;
  retryMinMs?: number;
  retryMaxMs?: number;
}

const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_STALE_MS = 10000;
const DEFAULT_RETRY_MIN_MS = 15;
const DEFAULT_RETRY_MAX_MS = 45;
const MAX_TRANSIENT_OPEN_ERRORS = 5;
const MAX_CLAIM_TURNS = 5;

async function resolveCanonicalPath(targetPath: string): Promise<string> {
  const abs = path.resolve(targetPath);
  const tail: string[] = [];
  let cur = abs;
  for (;;) {
    try {
      const real = await fs.realpath(cur);
      return tail.length ? path.join(real, ...tail.reverse()) : real;
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) {
        return abs;
      }
      tail.push(path.basename(cur));
      cur = parent;
    }
  }
}

export async function lockFilePathFor(targetPath: string, lockDir = os.tmpdir()): Promise<string> {
  const canonical = await resolveCanonicalPath(targetPath);
  const normalized = process.platform === 'win32' ? canonical.toLowerCase() : canonical;
  const hash = crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 32);
  return path.join(lockDir, `function-bookmarks-${hash}.lock`);
}

function errorCode(err: unknown): string | undefined {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function jitterDelay(minMs: number, maxMs: number): number {
  if (maxMs <= minMs) {
    return Math.max(1, minMs);
  }
  return Math.max(1, Math.round(minMs + Math.random() * (maxMs - minMs)));
}

type CreateResult = 'created' | 'exists' | 'denied' | 'impossible';

async function createLock(lockPath: string, token: string): Promise<CreateResult> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(lockPath, 'wx');
    await handle.writeFile(token, 'utf8');
    await handle.close();
    return 'created';
  } catch (err) {
    if (handle) {
      await handle.close().catch(() => undefined);
      await fs.rm(lockPath, { force: true }).catch(() => undefined);
    }
    const code = errorCode(err);
    if (code === 'EEXIST') {
      return 'exists';
    }
    return code === 'EPERM' || code === 'EACCES' || code === 'EBUSY' ? 'denied' : 'impossible';
  }
}

interface HeldLock {
  content: string;
  mtimeMs: number;
}

async function readLock(lockPath: string): Promise<HeldLock | undefined> {
  try {
    const [stat, content] = await Promise.all([fs.stat(lockPath), readTextIfExists(lockPath)]);
    return { content: content ?? '', mtimeMs: stat.mtimeMs };
  } catch {
    return undefined;
  }
}

function isStale(lock: HeldLock, staleMs: number): boolean {
  return Math.abs(Date.now() - lock.mtimeMs) > staleMs;
}

function claimPathFor(lockPath: string, lock: HeldLock, turn: number): string {
  const id = crypto.createHash('sha256').update(`${lock.mtimeMs}:${lock.content}`).digest('hex').slice(0, 16);
  return `${lockPath}.${id}.${turn}`;
}

async function claimStale(lockPath: string, lock: HeldLock, token: string, staleMs: number): Promise<string[] | undefined> {
  const claims: string[] = [];
  for (let turn = 0; turn < MAX_CLAIM_TURNS; turn++) {
    const claim = claimPathFor(lockPath, lock, turn);
    claims.push(claim);
    const result = await createLock(claim, token);
    if (result === 'created') {
      return claims;
    }
    const other = result === 'exists' ? await readLock(claim) : undefined;
    if (!other || !isStale(other, staleMs)) {
      return undefined;
    }
  }
  return undefined;
}

async function removeStaleLock(lockPath: string, token: string, staleMs: number): Promise<boolean> {
  const seen = await readLock(lockPath);
  if (!seen || !isStale(seen, staleMs)) {
    return false;
  }
  const claims = await claimStale(lockPath, seen, token, staleMs);
  if (!claims) {
    return false;
  }
  try {
    const now = await readLock(lockPath);
    if (!now || now.content !== seen.content || now.mtimeMs !== seen.mtimeMs) {
      return false;
    }
    await fs.rm(lockPath, { force: true });
    return true;
  } catch {
    return false;
  } finally {
    await Promise.all(claims.map((claim) => fs.rm(claim, { force: true }).catch(() => undefined)));
  }
}

type AcquireResult = 'acquired' | 'unavailable' | 'timeout';

async function acquire(lockPath: string, token: string, options: Required<Omit<FileLockOptions, 'onTimeout' | 'lockDir'>>): Promise<AcquireResult> {
  const deadline = Date.now() + options.timeoutMs;
  let deniedInRow = 0;
  for (;;) {
    const result = await createLock(lockPath, token);
    if (result === 'created') {
      return 'acquired';
    }
    if (result === 'impossible') {
      return 'unavailable';
    }
    const removed = result === 'exists' && (await removeStaleLock(lockPath, token, options.staleMs));
    deniedInRow = result === 'denied' && !(await pathExists(lockPath)) ? deniedInRow + 1 : 0;
    if (deniedInRow >= MAX_TRANSIENT_OPEN_ERRORS) {
      return 'unavailable';
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      const held = await readLock(lockPath);
      return held && isStale(held, options.staleMs) ? 'unavailable' : 'timeout';
    }
    if (!removed) {
      await sleep(Math.min(remaining, jitterDelay(options.retryMinMs, options.retryMaxMs)));
    }
  }
}

function keepFresh(lockPath: string, staleMs: number): () => void {
  if (staleMs <= 0) {
    return () => undefined;
  }
  const timer = setInterval(() => {
    const now = new Date();
    void fs.utimes(lockPath, now, now).catch(() => undefined);
  }, Math.max(50, Math.floor(staleMs / 3)));
  timer.unref?.();
  return () => clearInterval(timer);
}

async function release(lockPath: string, token: string): Promise<void> {
  if ((await readTextIfExists(lockPath)) === token) {
    await fs.rm(lockPath, { force: true }).catch(() => undefined);
  }
}

export async function withFileLock<T>(targetPath: string, fn: () => Promise<T>, options: FileLockOptions = {}): Promise<T> {
  const staleMs = options.staleMs ?? DEFAULT_STALE_MS;
  const lockPath = await lockFilePathFor(targetPath, options.lockDir);
  const token = `${process.pid}:${crypto.randomBytes(12).toString('hex')}`;
  const result = await acquire(lockPath, token, {
    staleMs,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    retryMinMs: options.retryMinMs ?? DEFAULT_RETRY_MIN_MS,
    retryMaxMs: options.retryMaxMs ?? DEFAULT_RETRY_MAX_MS,
  });
  if (result === 'timeout' && options.onTimeout !== 'proceed') {
    throw new FileLockTimeoutError(targetPath);
  }
  if (result !== 'acquired') {
    return fn();
  }
  const stopKeepingFresh = keepFresh(lockPath, staleMs);
  try {
    return await fn();
  } finally {
    stopKeepingFresh();
    await release(lockPath, token);
  }
}
