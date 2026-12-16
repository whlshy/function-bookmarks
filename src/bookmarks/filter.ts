export interface BookmarkQuery {
  text: string[];
  tags: string[];
  authors: string[];
}

export interface SearchFields {
  names: string[];
  tags: string[];
  author: string;
  file: string;
  folder?: string;
  func?: string;
  line?: string;
  note?: string;
}

export function parseQuery(query: string): BookmarkQuery {
  const q: BookmarkQuery = { text: [], tags: [], authors: [] };
  for (const token of query.trim().toLowerCase().split(/\s+/)) {
    if (!token) {
      continue;
    }
    if (token.startsWith('#')) {
      if (token.length > 1) {
        q.tags.push(token.slice(1));
      }
    } else if (token.startsWith('@')) {
      if (token.length > 1) {
        q.authors.push(token.slice(1));
      }
    } else {
      q.text.push(token);
    }
  }
  return q;
}

export function isEmptyQuery(q: BookmarkQuery): boolean {
  return q.text.length === 0 && q.tags.length === 0 && q.authors.length === 0;
}

const has = (value: string | undefined, term: string) => !!value && value.toLowerCase().includes(term);

export function matchesQuery(q: BookmarkQuery, f: SearchFields): boolean {
  if (!q.tags.every((t) => f.tags.some((tag) => has(tag, t)))) {
    return false;
  }
  if (q.authors.length && !q.authors.some((a) => has(f.author, a))) {
    return false;
  }
  return q.text.every(
    (t) =>
      f.names.some((n) => has(n, t)) ||
      f.tags.some((tag) => has(tag, t)) ||
      has(f.file, t) ||
      has(f.folder, t) ||
      has(f.func, t) ||
      has(f.line, t) ||
      has(f.note, t),
  );
}

export function highlightRanges(text: string, terms: string[]): [number, number][] {
  const lower = text.toLowerCase();
  if (lower.length !== text.length) {
    return [];
  }
  const ranges: [number, number][] = [];
  for (const term of terms) {
    if (!term) {
      continue;
    }
    for (let i = lower.indexOf(term); i >= 0; i = lower.indexOf(term, i + 1)) {
      ranges.push([i, i + term.length]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) {
      last[1] = Math.max(last[1], r[1]);
    } else {
      merged.push([r[0], r[1]]);
    }
  }
  return merged;
}
