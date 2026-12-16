import { findEnclosing } from '../detection/engine';
import { DetectedSymbol } from '../detection/types';

export type FollowSection = 'currentFile' | 'bookmarks';

export function chooseFollowSection(
  filterMode: 'all' | 'bookmarks',
  currentFileExpanded: boolean | undefined,
): FollowSection {
  if (filterMode === 'bookmarks' || currentFileExpanded === false) {
    return 'bookmarks';
  }
  return 'currentFile';
}

export type CursorBookmarkTarget =
  | { kind: 'line'; id: string }
  | { kind: 'symbol'; symbol: DetectedSymbol };

export interface CursorBookmarkInput {
  lineBookmarkId: string | undefined;
  symbols: DetectedSymbol[];
  line: number;
  favoritesShown: boolean;
  isFavorite: (symbol: DetectedSymbol) => boolean;
}

export function chooseCursorBookmarkTarget(input: CursorBookmarkInput): CursorBookmarkTarget | undefined {
  if (input.lineBookmarkId !== undefined) {
    return { kind: 'line', id: input.lineBookmarkId };
  }
  if (!input.favoritesShown) {
    return undefined;
  }
  for (const sym of findEnclosing(input.symbols, input.line)) {
    if (sym.kind === 'reference') {
      continue;
    }
    if (input.isFavorite(sym)) {
      return { kind: 'symbol', symbol: sym };
    }
  }
  return undefined;
}
