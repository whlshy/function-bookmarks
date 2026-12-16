import { BookmarkStatus, LineBookmark, LineChange } from './model';

export interface MovedByDelete {
  id: string;
  line: number;
  status?: BookmarkStatus;
  afterLine: number;
}

export interface DeletionRecord {
  change: LineChange;
  moved: MovedByDelete[];
  removed: LineBookmark[];
}

const MAX_RECORDS = 30;

function countNewlines(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) === 10) {
      n++;
    }
  }
  return n;
}

export function isUndoOf(undo: LineChange, del: LineChange): boolean {
  const removedLines = del.endLine - del.startLine;
  return (
    removedLines > 0 &&
    undo.startLine === del.startLine &&
    undo.startChar === del.startChar &&
    undo.endLine === undo.startLine &&
    undo.endChar === undo.startChar &&
    countNewlines(undo.text) === removedLines
  );
}

export class DeletionMemory {
  private readonly records = new Map<string, DeletionRecord[]>();

  remember(key: string, record: DeletionRecord): void {
    if (!record.moved.length && !record.removed.length) {
      return;
    }
    const list = this.records.get(key) ?? [];
    list.push(record);
    if (list.length > MAX_RECORDS) {
      list.splice(0, list.length - MAX_RECORDS);
    }
    this.records.set(key, list);
  }

  takeUndo(key: string, undo: LineChange): DeletionRecord | undefined {
    const list = this.records.get(key);
    if (!list) {
      return undefined;
    }
    for (let i = list.length - 1; i >= 0; i--) {
      if (isUndoOf(undo, list[i].change)) {
        const [record] = list.splice(i);
        if (!list.length) {
          this.records.delete(key);
        }
        return record;
      }
    }
    return undefined;
  }

  forget(key: string): void {
    this.records.delete(key);
  }
}
