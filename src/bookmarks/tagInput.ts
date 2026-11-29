import { parseTags } from './model';

/**
 * 標籤選單輸入框裡打的字（純函式，方便單元測試）。
 * - `fresh`：還沒有的新標籤
 * - `existing`：和既有標籤只差大小寫或前面的 `#` 的，改成既有的寫法（不另外新增大小寫不同的標籤）
 */
export function typedTags(value: string, known: readonly string[]): { fresh: string[]; existing: string[] } {
  const fresh: string[] = [];
  const existing: string[] = [];
  for (const word of parseTags(value)) {
    const same = known.find((k) => k.toLowerCase() === word.toLowerCase());
    if (same) {
      if (!existing.includes(same)) {
        existing.push(same);
      }
    } else if (!fresh.some((f) => f.toLowerCase() === word.toLowerCase())) {
      fresh.push(word);
    }
  }
  return { fresh, existing };
}

/** 從輸入框拿掉已經加入的字，其他還沒處理的字留著。 */
export function removeTypedWords(value: string, done: readonly string[]): string {
  const lower = new Set(done.map((d) => d.toLowerCase()));
  return parseTags(value)
    .filter((w) => !lower.has(w.toLowerCase()))
    .join(' ');
}
