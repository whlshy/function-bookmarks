import { relocateBookmarks } from '../bookmarks/relocate';
import { LineBookmark, makeAnchor, newBookmarkId } from '../bookmarks/model';
import { detectSymbols, findByPath, findInnermost } from '../detection/engine';
import { DetectedSymbol, DetectionResult } from '../detection/types';
import { StoreData, SymbolMark, updateLine } from '../storage/marks';
import { reconcileFile } from '../storage/reconcile';
import { applicableRules, ruleAppliesTo, Settings } from './settings';

export type FavoriteStatus = 'ok' | 'missing' | 'noFile';

export function rulesCover(settings: Settings, languageId: string | undefined, rel: string, fullPath: string): boolean {
  if (!languageId || settings.source !== 'rules') {
    return false;
  }
  return applicableRules(settings.rules, languageId, rel, fullPath).length > 0;
}

export function detectWithRules(text: string, languageId: string, settings: Settings, rel: string, fullPath: string): DetectionResult {
  return detectSymbols(text, languageId, settings.rules, { isApplicable: (rule) => ruleAppliesTo(rule, rel, fullPath) });
}

export function symbolAtNameLine(symbols: DetectedSymbol[], line: number): DetectedSymbol | undefined {
  let hit: DetectedSymbol | undefined;
  const walk = (list: DetectedSymbol[]) => {
    for (const s of list) {
      if (s.nameLine === line && s.kind !== 'reference') {
        hit = s;
      }
      walk(s.children);
    }
  };
  walk(symbols);
  return hit;
}

export function newLineBookmark(lines: string[], symbols: DetectedSymbol[], file: string, line: number, label?: string, now = new Date()): LineBookmark {
  const sym = findInnermost(symbols, line);
  const bm: LineBookmark = {
    id: newBookmarkId(),
    file,
    line,
    anchor: makeAnchor(lines, line, sym?.path, sym?.startLine),
    createdAt: now.toISOString(),
  };
  if (label?.trim()) {
    bm.label = label.trim();
  }
  return bm;
}

export function resolveFavorite(
  mark: Pick<SymbolMark, 'path' | 'kind'>,
  symbols: DetectedSymbol[] | undefined,
): { symbol?: DetectedSymbol; status: FavoriteStatus } {
  if (!symbols) {
    return { status: 'noFile' };
  }
  const symbol = findByPath(symbols, mark.path, mark.kind);
  return symbol ? { symbol, status: 'ok' } : { status: 'missing' };
}

export function favoriteLineUpdates<T extends { mark: SymbolMark; symbol?: DetectedSymbol }>(resolved: T[]): { item: T; line: number }[] {
  return resolved.filter((r) => r.symbol && r.mark.line !== r.symbol.nameLine).map((r) => ({ item: r, line: r.symbol!.nameLine }));
}

export function syncFileMarks(data: StoreData, file: string, symbols: DetectedSymbol[]): StoreData {
  let next = reconcileFile(data, file, symbols);
  for (const mark of next.symbols.filter((m) => m.file === file)) {
    const { symbol } = resolveFavorite(mark, symbols);
    if (symbol && mark.line !== symbol.nameLine) {
      next = updateLine(next, mark, symbol.nameLine);
    }
  }
  return next;
}

export function checkLineBookmarks(
  bookmarks: Pick<LineBookmark, 'id' | 'line' | 'anchor' | 'status'>[],
  lines: string[],
  symbols: DetectedSymbol[] = [],
): { id: string; line: number; status?: 'lost' }[] {
  const symbolStart = (p: string) => findByPath(symbols, p)?.startLine;
  const withAnchor = bookmarks.filter((b) => b.anchor);
  const found = new Map(relocateBookmarks(withAnchor, undefined, lines, symbolStart).map((r) => [r.id, r]));
  const last = Math.max(0, lines.length - 1);
  return bookmarks.map((b) => found.get(b.id) ?? { id: b.id, line: Math.min(Math.max(0, b.line), last) });
}
