import * as vscode from 'vscode';
import { BookmarkEntry, MarkStore } from '../storage/store';
import { FavoritesModel, ResolvedFavorite } from '../symbols/favorites';
import { LineBookmark } from './model';

export type BookmarkItem =
  | { kind: 'line'; folder: vscode.WorkspaceFolder; uri: vscode.Uri; file: string; line: number; entry: BookmarkEntry }
  | { kind: 'symbol'; folder: vscode.WorkspaceFolder; uri: vscode.Uri; file: string; line?: number; fav: ResolvedFavorite };

export function allBookmarkItems(store: MarkStore, favorites: FavoritesModel): BookmarkItem[] {
  const items: BookmarkItem[] = [];
  for (const e of store.allBookmarks()) {
    items.push({ kind: 'line', folder: e.folder, uri: e.uri, file: e.bookmark.file, line: e.bookmark.line, entry: e });
  }
  for (const fav of favorites.all) {
    const line = fav.symbol?.nameLine ?? (fav.status === 'ok' ? fav.mark.line : undefined);
    items.push({ kind: 'symbol', folder: fav.folder, uri: fav.uri, file: fav.mark.file, line, fav });
  }
  return items;
}

export function shownBookmarkItems(
  store: MarkStore,
  favorites: FavoritesModel,
  options: { includeNotOnBranch?: boolean } = {},
): BookmarkItem[] {
  const items: BookmarkItem[] = [];
  for (const e of store.shownBookmarks(options)) {
    items.push({ kind: 'line', folder: e.folder, uri: e.uri, file: e.bookmark.file, line: e.bookmark.line, entry: e });
  }
  if (store.favoritesShown) {
    for (const fav of favorites.all) {
      if (!store.inActiveSet(fav.mark)) {
        continue;
      }
      const line = fav.symbol?.nameLine ?? (fav.status === 'ok' ? fav.mark.line : undefined);
      items.push({ kind: 'symbol', folder: fav.folder, uri: fav.uri, file: fav.mark.file, line, fav });
    }
  }
  return items;
}

export function itemTags(i: BookmarkItem): string[] {
  return (i.kind === 'line' ? i.entry.bookmark.tags : i.fav.mark.tags) ?? [];
}

export function compareItems(a: BookmarkItem, b: BookmarkItem): number {
  return (
    a.file.localeCompare(b.file) ||
    (a.line ?? Number.MAX_SAFE_INTEGER) - (b.line ?? Number.MAX_SAFE_INTEGER) ||
    (a.kind === b.kind ? 0 : a.kind === 'symbol' ? -1 : 1)
  );
}

export function lineBookmarkOf(i: BookmarkItem): LineBookmark | undefined {
  return i.kind === 'line' ? i.entry.bookmark : undefined;
}

export function itemSource(i: BookmarkItem): string {
  return i.kind === 'line' ? (i.entry.bookmark.source?.author ?? '') : '';
}
