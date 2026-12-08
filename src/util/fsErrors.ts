/**
 * 檔案系統錯誤分類：統一判斷 Node `fs` 與 VS Code `workspace.fs` 的錯誤碼，不依賴 `instanceof`。
 */

/** 是否為「找不到檔案或目錄」錯誤（同時支援 Node `ENOENT` 與 VS Code `FileNotFound`）。 */
export function isNotFound(err: unknown): boolean {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return code === 'ENOENT' || code === 'FileNotFound';
}
