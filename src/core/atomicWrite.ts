/**
 * 原子寫入工具：先寫入同目錄的唯一暫存檔，再以 rename 覆蓋目標檔。
 * 不依賴編輯器（vscode），由擴充套件與 CLI 共用，避免另一端讀到空檔或寫到一半的 JSON。
 */
import * as fs from 'fs/promises';
import * as path from 'path';

let tempSeq = 0;

/** 產生與目標檔案同目錄的唯一暫存檔路徑（含 pid 與遞增序號，以 `.tmp` 結尾）。 */
export function atomicTempPath(targetPath: string): string {
  return `${targetPath}.${process.pid}.${++tempSeq}.tmp`;
}

/**
 * 判斷路徑（POSIX 或 Windows 相對／完整路徑）是否為指定目標檔的原子寫入暫存檔
 * （`<targetRelativePath>.<...>.tmp`，且最後一段不含路徑分隔符）。
 */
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
  // tail 必須至少有字元加上 `.tmp`，且不能跨目錄
  return tail !== undefined && tail.length > 4 && !tail.includes('/');
}

/** 原子寫入最終採用的完成方式：`renamed` 為暫存檔改名覆蓋；`overwritten` 為改名持續失敗後的直接覆寫退路。 */
export type AtomicWriteMode = 'renamed' | 'overwritten';

export interface AtomicWriteOptions {
  /** 覆寫底層改名函式（單元測試用，可穩定驗證改名持續失敗時的退路）。 */
  rename?: (from: string, to: string) => Promise<void>;
  /** 改名最大嘗試次數（預設 10）。 */
  maxAttempts?: number;
  /** 退避基準延遲毫秒（預設 40，10 次平均總等待約 1.8 秒）。 */
  baseDelayMs?: number;
}

/**
 * 將暫存檔改名覆蓋目標檔；遇到 Windows 檔案短暫鎖定（防毒軟體、另一行程剛讀完等）時以帶抖動的退避重試，
 * 總重試時間拉長至約 1.5～2 秒，降低與併發讀檔碰撞而退回非原子覆寫的機率。
 */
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

/**
 * 以原子方式寫入文字檔：
 * 1. 確保父目錄存在並寫入同目錄的唯一 `.tmp` 暫存檔。
 * 2. 以 `renameWithRetry` 覆蓋目標檔，成功時回傳 `'renamed'`。
 * 3. 若改名持續失敗（例如防毒軟體長時間鎖檔），清掉暫存檔並退回直接覆寫，回傳 `'overwritten'`。
 */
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
    // 改名一直失敗（例如防毒軟體長時間鎖住）：清掉暫存檔並退回直接覆寫
    await fs.rm(tmp, { force: true }).catch(() => undefined);
    await fs.writeFile(targetPath, content, 'utf8');
    return 'overwritten';
  }
}
