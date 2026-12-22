import { MaskedText } from '../maskedText';

type Keyword = 'type' | 'let';

const LINE_RE = /^[ \t]*(?=\S)(?:(?:\[<[^\r\n]*?>\][ \t]*)*(?:static[ \t]+)?(?<keyword>type|let|and)(?=[ \t]))?/gm;

const continued = new WeakMap<MaskedText, Map<number, Keyword>>();

function findContinued(source: MaskedText): Map<number, Keyword> {
  const found = new Map<number, Keyword>();
  const opened: { indent: number; keyword: Keyword }[] = [];
  for (const { groups, index } of source.masked.matchAll(LINE_RE)) {
    const indent = source.indentAt(index);
    while (opened.length && opened[opened.length - 1].indent > indent) {
      opened.pop();
    }
    const last = opened[opened.length - 1] as (typeof opened)[number] | undefined;
    const keyword = groups?.keyword as Keyword | 'and' | undefined;
    if (keyword === 'and') {
      if (last?.indent === indent) {
        found.set(index, last.keyword);
      }
    } else if (keyword) {
      if (last?.indent === indent) {
        opened.pop();
      }
      opened.push({ indent, keyword });
    }
  }
  return found;
}

export function continues(keyword: Keyword) {
  return (source: MaskedText, { start, name }: { start: number; name: string }): boolean => {
    if (!source.masked.startsWith('and', start)) {
      return true;
    }
    let found = continued.get(source);
    if (!found) {
      found = findContinued(source);
      continued.set(source, found);
    }
    const lineStart = source.masked.lastIndexOf('\n', start) + 1;
    return (found.get(lineStart) ?? (/^[A-Z]/.test(name) ? 'type' : 'let')) === keyword;
  };
}
