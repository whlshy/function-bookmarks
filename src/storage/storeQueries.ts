import type * as vscode from 'vscode';
import type { BookmarkEntry, FavoriteEntry, NumberedEntry } from './store';
import type { StoreData } from './marks';

export interface FolderData {
  folder: vscode.WorkspaceFolder;
  data: StoreData | undefined;
}

export function collectSources(datas: Iterable<StoreData>): string[] {
  const out = new Set<string>();
  for (const d of datas) {
    for (const b of d.bookmarks ?? []) {
      if (b.source) {
        out.add(b.source.author);
      }
    }
  }
  return [...out].sort((a, b) => a.localeCompare(b));
}

export function collectTags(bookmarks: BookmarkEntry[], favorites: FavoriteEntry[]): string[] {
  const out = new Set<string>();
  for (const e of bookmarks) {
    for (const t of e.bookmark.tags ?? []) {
      out.add(t);
    }
  }
  for (const f of favorites) {
    for (const t of f.mark.tags ?? []) {
      out.add(t);
    }
  }
  return [...out].sort();
}

export function collectTagColors(folders: FolderData[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const { data } of folders) {
    for (const [tag, color] of Object.entries(data?.tagColors ?? {})) {
      if (!out.has(tag)) {
        out.set(tag, color);
      }
    }
  }
  return out;
}

export function collectNumbered(
  folders: FolderData[],
  uriOf: (folder: vscode.WorkspaceFolder, rel: string) => vscode.Uri,
): Map<number, NumberedEntry> {
  const out = new Map<number, NumberedEntry>();
  for (const { folder, data } of folders) {
    for (const bookmark of data?.bookmarks ?? []) {
      if (bookmark.number && !out.has(bookmark.number)) {
        out.set(bookmark.number, { kind: 'line', folder, uri: uriOf(folder, bookmark.file), bookmark });
      }
    }
    for (const mark of data?.symbols ?? []) {
      if (mark.favorite && mark.number && !out.has(mark.number)) {
        out.set(mark.number, { kind: 'symbol', folder, uri: uriOf(folder, mark.file), mark });
      }
    }
  }
  return out;
}
