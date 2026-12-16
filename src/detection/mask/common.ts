export function escapeStep(text: string, j: number): number {
  if (text[j] !== '\\') {
    return 1;
  }
  return text[j + 1] === '\r' && text[j + 2] === '\n' ? 3 : 2;
}

export function blank(out: string[], text: string, from: number, to: number): void {
  for (let i = from; i < to; i++) {
    const ch = text[i];
    out[i] = ch === '\n' || ch === '\r' ? ch : ' ';
  }
}
