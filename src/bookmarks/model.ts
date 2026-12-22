export interface BookmarkAnchor {
  text: string;
  before: string[];
  after: string[];
  symbolPath?: string;
  symbolOffset?: number;
}

export interface LineBookmark {
  id: string;
  file: string;
  line: number;
  label?: string;
  tags?: string[];
  note?: string;
  anchor?: BookmarkAnchor;
  status?: BookmarkStatus;
  positions?: Record<string, BranchPosition>;
  scope?: 'branch';
  homeBranch?: string;
  source?: BookmarkSource;
  symbol?: { path: string; kind: string };
  number?: number;
  color?: string;
  createdAt?: string;
}

export type BookmarkStatus = 'ok' | 'lost' | 'notOnBranch';

export interface BookmarkSource {
  author: string;
  importId: string;
  originalId: string;
  importedAt: string;
}

export function sourceOf(b: { source?: BookmarkSource }): string {
  return b.source?.author ?? '';
}

export interface BranchPosition {
  line: number;
  status?: 'lost' | 'notOnBranch';
}

export function visibleOnBranch(b: Pick<LineBookmark, 'scope' | 'homeBranch'>, branch: string | undefined): boolean {
  return b.scope !== 'branch' || !b.homeBranch || b.homeBranch === branch;
}

export type OnLineDelete = 'moveToNext' | 'markLost' | 'remove';

export interface LineChange {
  startLine: number;
  startChar: number;
  endLine: number;
  endChar: number;
  text: string;
  blankBefore?: boolean;
}

export interface ShiftResult {
  line: number;
  deleted: boolean;
}

export function countNewlines(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) === 10) {
      n++;
    }
  }
  return n;
}

export function shiftLine(line: number, change: LineChange): ShiftResult {
  const inserted = countNewlines(change.text);
  const removed = change.endLine - change.startLine;
  const delta = inserted - removed;
  if (line < change.startLine) {
    return { line, deleted: false };
  }
  if (line > change.endLine || (line === change.endLine && change.endChar === 0 && change.endLine > change.startLine)) {
    return { line: line + delta, deleted: false };
  }
  if (line === change.startLine) {
    const pureInsert = change.startLine === change.endLine && change.startChar === change.endChar;
    if (pureInsert && (change.startChar === 0 || change.blankBefore) && /\n[ \t]*$/.test(change.text)) {
      return { line: line + inserted, deleted: false };
    }
    if (change.startChar === 0 && change.endLine > change.startLine && change.text === '') {
      return { line, deleted: true };
    }
    return { line, deleted: false };
  }
  return { line: change.startLine + inserted, deleted: true };
}

export function applyChanges(
  bookmark: Pick<LineBookmark, 'line' | 'status'>,
  changes: LineChange[],
  onDelete: OnLineDelete,
): { line: number; status?: BookmarkStatus } | undefined {
  let line = bookmark.line;
  let deleted = false;
  const ordered = [...changes].sort((a, b) => b.startLine - a.startLine || b.startChar - a.startChar);
  for (const c of ordered) {
    const r = shiftLine(line, c);
    line = r.line;
    deleted = deleted || r.deleted;
  }
  if (deleted) {
    if (onDelete === 'remove') {
      return undefined;
    }
    return { line, status: onDelete === 'markLost' ? 'lost' : bookmark.status };
  }
  return { line, status: bookmark.status };
}

export function sortBookmarks<T extends Pick<LineBookmark, 'file' | 'line'>>(list: T[]): T[] {
  return [...list].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

export type NavigationEmptyReason = 'noMatch' | 'noBookmarksInFile' | 'noBookmarks';

export interface NavigationFilterOptions<T> {
  fileKey: (item: T) => string;
  currentFile?: string;
  currentFileOnly?: boolean;
  searchMatch?: (item: T) => boolean;
}

export interface NavigationPool<T> {
  items: T[];
  searchActive: boolean;
  emptyReason?: NavigationEmptyReason;
}

export function filterNavigationItems<T extends { line?: number }>(
  all: readonly T[],
  options: NavigationFilterOptions<T>,
): NavigationPool<T & { line: number }> {
  const withLine = all.filter((i): i is T & { line: number } => i.line !== undefined);
  const searchActive = options.searchMatch !== undefined;
  const matched = options.searchMatch ? withLine.filter(options.searchMatch) : withLine;
  const currentFileOnly = Boolean(options.currentFileOnly);
  const items = currentFileOnly
    ? options.currentFile !== undefined
      ? matched.filter((i) => options.fileKey(i) === options.currentFile)
      : []
    : matched;
  if (items.length > 0) {
    return { items, searchActive };
  }
  let emptyReason: NavigationEmptyReason;
  if (searchActive) {
    const hasInCurrentFile =
      currentFileOnly && options.currentFile !== undefined && withLine.some((i) => options.fileKey(i) === options.currentFile);
    emptyReason = currentFileOnly && matched.length > 0 && !hasInCurrentFile ? 'noBookmarksInFile' : 'noMatch';
  } else {
    emptyReason = currentFileOnly ? 'noBookmarksInFile' : 'noBookmarks';
  }
  return { items, searchActive, emptyReason };
}

export function neighbor<T extends Pick<LineBookmark, 'file' | 'line'>>(
  list: T[],
  file: string | undefined,
  line: number,
  direction: 1 | -1,
  wrap = true,
): T | undefined {
  const sorted = sortBookmarks(list);
  if (sorted.length === 0) {
    return undefined;
  }
  if (file === undefined) {
    return direction === 1 ? sorted[0] : sorted[sorted.length - 1];
  }
  const cmp = (b: T) => b.file.localeCompare(file) || b.line - line;
  if (direction === 1) {
    return sorted.find((b) => cmp(b) > 0) ?? (wrap ? sorted[0] : undefined);
  }
  return [...sorted].reverse().find((b) => cmp(b) < 0) ?? (wrap ? sorted[sorted.length - 1] : undefined);
}

export function tourCandidateIndices(length: number, currentIndex: number, direction: 1 | -1): number[] {
  if (length <= 0) {
    return [];
  }
  const start =
    currentIndex < 0 || currentIndex >= length
      ? direction === 1
        ? 0
        : length - 1
      : ((currentIndex + direction) % length + length) % length;
  const order: number[] = [];
  for (let offset = 0; offset < length; offset++) {
    order.push(((start + offset * direction) % length + length) % length);
  }
  return order;
}

export async function findAvailableTourStep<T>(
  steps: readonly T[],
  currentIndex: number,
  direction: 1 | -1,
  isAvailable: (step: T, index: number) => Promise<boolean> | boolean,
): Promise<{ step: T; index: number } | undefined> {
  for (const index of tourCandidateIndices(steps.length, currentIndex, direction)) {
    if (await isAvailable(steps[index], index)) {
      return { step: steps[index], index };
    }
  }
  return undefined;
}

export function suggestName(input: {
  selection?: string;
  word?: string;
  symbolName?: string;
  lineText: string;
}): string {
  const sel = input.selection?.trim();
  if (sel && !sel.includes('\n') && sel.length <= 80) {
    return sel;
  }
  if (input.word?.trim()) {
    return input.word.trim();
  }
  if (input.symbolName) {
    return input.symbolName;
  }
  return input.lineText.trim().slice(0, 80);
}

export function parseTags(input: string): string[] {
  const out: string[] = [];
  for (const raw of input.split(/[\s,，、]+/)) {
    const t = raw.replace(/^#+/, '').trim();
    if (t && !out.includes(t)) {
      out.push(t);
    }
  }
  return out;
}

export function newBookmarkId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function makeAnchor(lines: string[], line: number, symbolPath?: string, symbolStartLine?: number): BookmarkAnchor {
  const get = (i: number) => (i >= 0 && i < lines.length ? lines[i].trim() : '');
  return {
    text: get(line),
    before: [get(line - 2), get(line - 1)],
    after: [get(line + 1), get(line + 2)],
    symbolPath,
    symbolOffset: symbolPath !== undefined && symbolStartLine !== undefined ? line - symbolStartLine : undefined,
  };
}

export function isWholeDocumentReplace(changes: LineChange[], newLineCount: number): boolean {
  if (changes.length !== 1) {
    return false;
  }
  const c = changes[0];
  const removed = c.endLine - c.startLine;
  const inserted = c.text.split('\n').length - 1;
  const oldLineCount = newLineCount - inserted + removed;
  return c.startLine === 0 && c.startChar === 0 && removed >= 5 && removed >= Math.floor(oldLineCount * 0.9) - 1;
}

export function isBlockReplace(changes: LineChange[]): boolean {
  return changes.some((c) => c.endLine > c.startLine && countNewlines(c.text) > 0);
}
