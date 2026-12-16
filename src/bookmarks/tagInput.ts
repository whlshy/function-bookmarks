import { parseTags } from './model';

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

export function removeTypedWords(value: string, done: readonly string[]): string {
  const lower = new Set(done.map((d) => d.toLowerCase()));
  return parseTags(value)
    .filter((w) => !lower.has(w.toLowerCase()))
    .join(' ');
}
