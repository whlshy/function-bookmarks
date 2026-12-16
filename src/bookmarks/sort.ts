import { LineBookmark } from './model';

export type FileBookmarkSort = 'line' | 'title' | 'created';

export interface SortableBookmark {
  kind: 'line' | 'symbol';
  title: string;
  line?: number;
  createdAt?: string;
}

const titleCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function lineBookmarkTitle(b: Pick<LineBookmark, 'label' | 'symbol' | 'anchor' | 'line'>): string {
  return b.label ?? (b.symbol ? (b.symbol.path.split('.').pop() ?? b.symbol.path) : undefined) ?? (b.anchor?.text || `#${b.line + 1}`);
}

export function symbolBookmarkTitle(mark: { path: string; alias?: string }): string {
  return mark.alias ?? (mark.path.split('.').pop() ?? mark.path);
}

export function compareByTitle(a: SortableBookmark, b: SortableBookmark): number {
  return (
    titleCollator.compare(a.title, b.title) ||
    (a.line ?? Number.MAX_SAFE_INTEGER) - (b.line ?? Number.MAX_SAFE_INTEGER) ||
    (a.kind === b.kind ? 0 : a.kind === 'symbol' ? -1 : 1)
  );
}

export function compareByCreated(
  a: Pick<SortableBookmark, 'kind' | 'line' | 'createdAt'>,
  b: Pick<SortableBookmark, 'kind' | 'line' | 'createdAt'>,
): number {
  const ta = a.createdAt ? Date.parse(a.createdAt) : Number.NaN;
  const tb = b.createdAt ? Date.parse(b.createdAt) : Number.NaN;
  const hasA = Number.isFinite(ta);
  const hasB = Number.isFinite(tb);
  if (hasA && hasB && ta !== tb) {
    return ta - tb;
  }
  if (hasA !== hasB) {
    return hasA ? -1 : 1;
  }
  return (
    (a.line ?? Number.MAX_SAFE_INTEGER) - (b.line ?? Number.MAX_SAFE_INTEGER) ||
    (a.kind === b.kind ? 0 : a.kind === 'symbol' ? -1 : 1)
  );
}

export function moveCandidates<T extends { line: number; status?: string }>(list: readonly T[], line: number): T[] {
  return list
    .filter((b) => b.status !== 'notOnBranch' && !(b.line === line && b.status !== 'lost'))
    .sort(
      (a, b) =>
        Number(b.status === 'lost') - Number(a.status === 'lost') ||
        Math.abs(a.line - line) - Math.abs(b.line - line) ||
        a.line - b.line,
    );
}
