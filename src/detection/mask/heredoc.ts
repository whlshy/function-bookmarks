import { lineEndOffset } from '../lines';

export interface Heredoc {
  word: string;
  closingIndent: 'none' | 'tabs' | 'any';
}

const CLOSING_INDENT: Record<Heredoc['closingIndent'], RegExp> = { none: /^/, tabs: /^\t+/, any: /^[ \t]+/ };

function closingWordAt(text: string, lineStart: number, lineEnd: number, indent: Heredoc['closingIndent']): string {
  const end = lineEnd > lineStart && text[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd;
  return text.slice(lineStart, end).replace(CLOSING_INDENT[indent], '');
}

export function heredocsEnd(text: string, openingLineEnd: number, heredocs: readonly Heredoc[]): number {
  let end = openingLineEnd;
  for (const { word, closingIndent } of heredocs) {
    let closed = false;
    while (!closed && end < text.length) {
      const start = end + 1;
      end = lineEndOffset(text, start);
      closed = closingWordAt(text, start, end, closingIndent) === word;
    }
  }
  return Math.min(end, text.length);
}

export function heredocCloser(text: string): (heredoc: Heredoc, from: number) => boolean {
  const lastLines = new Map<Heredoc['closingIndent'], Map<string, number>>();
  return ({ word, closingIndent }, from) => {
    let lines = lastLines.get(closingIndent);
    if (!lines) {
      lines = new Map();
      for (let start = 0; start < text.length; ) {
        const end = lineEndOffset(text, start);
        lines.set(closingWordAt(text, start, end, closingIndent), start);
        start = end + 1;
      }
      lastLines.set(closingIndent, lines);
    }
    return (lines.get(word) ?? -1) > from;
  };
}
