import { bookmarkTitle } from '../bookmarks/commands';
import { SearchFields } from '../bookmarks/filter';
import { compareByCreated, compareByTitle, lineBookmarkTitle, symbolBookmarkTitle } from '../bookmarks/sort';
import { BookmarkItem } from '../bookmarks/unified';

export function compareBookmarkItemsByTitle(a: BookmarkItem, b: BookmarkItem): number {
  return compareByTitle(
    a.kind === 'line'
      ? { kind: 'line', title: lineBookmarkTitle(a.entry.bookmark), line: a.line }
      : { kind: 'symbol', title: symbolBookmarkTitle(a.fav.mark), line: a.line },
    b.kind === 'line'
      ? { kind: 'line', title: lineBookmarkTitle(b.entry.bookmark), line: b.line }
      : { kind: 'symbol', title: symbolBookmarkTitle(b.fav.mark), line: b.line },
  );
}

export function compareBookmarkItemsByCreated(a: BookmarkItem, b: BookmarkItem): number {
  return compareByCreated(
    a.kind === 'line'
      ? { kind: 'line', line: a.line, createdAt: a.entry.bookmark.createdAt }
      : { kind: 'symbol', line: a.line, createdAt: a.fav.mark.addedAt },
    b.kind === 'line'
      ? { kind: 'line', line: b.line, createdAt: b.entry.bookmark.createdAt }
      : { kind: 'symbol', line: b.line, createdAt: b.fav.mark.addedAt },
  );
}

export function searchFields(i: BookmarkItem): SearchFields {
  if (i.kind === 'line') {
    const b = i.entry.bookmark;
    return {
      names: [bookmarkTitle(b)],
      tags: b.tags ?? [],
      author: b.source?.author ?? '',
      file: b.file,
      func: b.anchor?.symbolPath ?? b.symbol?.path,
      line: b.anchor?.text,
      note: b.note,
    };
  }
  const m = i.fav.mark;
  const name = m.path.split('.').pop() ?? m.path;
  return {
    names: m.alias ? [m.alias, name] : [name],
    tags: m.tags ?? [],
    author: '',
    file: m.file,
    func: m.path,
    note: m.note,
  };
}

export function distinctCount(items: BookmarkItem[]): number {
  return new Set(items.map((i) => (i.kind === 'line' ? `l:${i.entry.bookmark.id}` : `f:${i.fav.uri.toString()}::${i.fav.mark.kind}:${i.fav.mark.path}`))).size;
}
