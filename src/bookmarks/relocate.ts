import { BookmarkAnchor, BranchPosition, LineBookmark } from './model';

export interface Hunk {
  oldStart: number;
  oldEnd: number;
  newStart: number;
  newEnd: number;
}

export function hashLine(line: string): number {
  const s = line.replace(/\s+$/, '');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

export function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}

export function hashLines(text: string): number[] {
  return splitLines(text).map(hashLine);
}

export interface LineHashEdit {
  startLine: number;
  endLine: number;
  text: string;
}

export function updateLineHashes(
  old: readonly number[],
  edits: readonly LineHashEdit[],
  newLineCount: number,
  lineAt: (line: number) => string,
): number[] | undefined {
  const sorted = [...edits].sort((a, b) => a.startLine - b.startLine);
  const out: number[] = [];
  let oldPos = 0;
  let delta = 0;
  for (const e of sorted) {
    if (e.startLine < oldPos || e.endLine < e.startLine || e.endLine >= old.length) {
      return undefined;
    }
    const added = splitLines(e.text).length;
    for (let i = oldPos; i < e.startLine; i++) {
      out.push(old[i]);
    }
    const newStart = e.startLine + delta;
    for (let i = 0; i < added; i++) {
      out.push(hashLine(lineAt(newStart + i)));
    }
    oldPos = e.endLine + 1;
    delta += added - (e.endLine - e.startLine + 1);
  }
  for (let i = oldPos; i < old.length; i++) {
    out.push(old[i]);
  }
  return out.length === newLineCount ? out : undefined;
}

const MAX_EDIT_DISTANCE = 4000;

export function diffLines(a: number[], b: number[]): Hunk[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start++;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const A = a.slice(start, endA);
  const B = b.slice(start, endB);
  const n = A.length;
  const m = B.length;
  if (n === 0 && m === 0) {
    return [];
  }
  if (n === 0 || m === 0) {
    return [{ oldStart: start, oldEnd: endA, newStart: start, newEnd: endB }];
  }
  const max = n + m;
  const offset = max;
  const v = new Int32Array(2 * max + 2);
  const trace: Int32Array[] = [];
  let found = false;
  for (let d = 0; d <= max && d <= MAX_EDIT_DISTANCE; d++) {
    trace.push(v.slice(offset - d, offset + d + 1));
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1];
      } else {
        x = v[offset + k - 1] + 1;
      }
      let y = x - k;
      while (x < n && y < m && A[x] === B[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
    if (found) {
      break;
    }
  }
  if (!found) {
    return [{ oldStart: start, oldEnd: endA, newStart: start, newEnd: endB }];
  }
  const matches: [number, number][] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d--) {
    const vd = trace[d];
    const k = x - y;
    let prevK: number;
    if (k === -d || (k !== d && vd[d + k - 1] < vd[d + k + 1])) {
      prevK = k + 1;
    } else {
      prevK = k - 1;
    }
    const prevX = d > 0 ? vd[d + prevK] : 0;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x--;
      y--;
      matches.push([x, y]);
    }
    if (d > 0) {
      x = prevX;
      y = prevY;
    }
  }
  matches.reverse();
  const hunks: Hunk[] = [];
  let ai = 0;
  let bi = 0;
  for (const [mx, my] of [...matches, [n, m] as [number, number]]) {
    if (mx > ai || my > bi) {
      hunks.push({ oldStart: start + ai, oldEnd: start + mx, newStart: start + bi, newEnd: start + my });
    }
    ai = mx + 1;
    bi = my + 1;
  }
  return hunks;
}

export function mapLine(line: number, hunks: Hunk[]): { line: number; changed: boolean } {
  let delta = 0;
  for (const h of hunks) {
    if (line < h.oldStart) {
      break;
    }
    if (line < h.oldEnd) {
      return { line: h.newStart, changed: true };
    }
    delta += h.newEnd - h.newStart - (h.oldEnd - h.oldStart);
  }
  return { line: line + delta, changed: false };
}

function mapLineExpected(line: number, hunks: Hunk[]): { line: number; expected: number; changed: boolean } {
  let delta = 0;
  for (const h of hunks) {
    if (line < h.oldStart) {
      break;
    }
    if (line < h.oldEnd) {
      const expected = h.newEnd > h.newStart ? Math.min(h.newStart + (line - h.oldStart), h.newEnd - 1) : h.newStart;
      return { line: h.newStart, expected, changed: true };
    }
    delta += h.newEnd - h.newStart - (h.oldEnd - h.oldStart);
  }
  const shifted = line + delta;
  return { line: shifted, expected: shifted, changed: false };
}

export function conflictRegions(lines: string[]): [number, number][] {
  const out: [number, number][] = [];
  let open = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^<{7}(\s|$)/.test(lines[i])) {
      open = i;
    } else if (open >= 0 && /^>{7}(\s|$)/.test(lines[i])) {
      out.push([open, i]);
      open = -1;
    }
  }
  return out;
}

function levenshtein(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  const prev = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) {
    prev[j] = j;
  }
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

export function similarity(a: string, b: string): number {
  const x = a.trim().slice(0, 200);
  const y = b.trim().slice(0, 200);
  if (!x && !y) {
    return 1;
  }
  const max = Math.max(x.length, y.length);
  return 1 - levenshtein(x, y) / max;
}

function contextScore(lines: string[], i: number, anchor: BookmarkAnchor): number {
  const at = (j: number) => (j >= 0 && j < lines.length ? lines[j].trim() : undefined);
  let score = 0;
  const pairs: [string | undefined, string | undefined][] = [
    [anchor.before[1], at(i - 1)],
    [anchor.before[0], at(i - 2)],
    [anchor.after[0], at(i + 1)],
    [anchor.after[1], at(i + 2)],
  ];
  for (const [want, got] of pairs) {
    if (want && got !== undefined && want === got) {
      score++;
    }
  }
  return score;
}

const COMMON_WORDS = new Set([
  'pass', 'else', 'elif', 'break', 'except', 'raise', 'yield', 'begin', 'then', 'return', 'continue', 'finally', 'default', 'endblock', 'endfor', 'endif', 'endwith', 'endpartialdef',
  'endcomment', 'endverbatim', 'document', 'script', 'template', 'endmacro',
]);

function isTrivial(text: string): boolean {
  const words = text.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
  const beyondAscii = words.replace(/[a-z0-9]+/g, '');
  return [...words].length + [...beyondAscii].length < 4 || COMMON_WORDS.has(words);
}

export function relocate(
  lines: string[],
  anchor: BookmarkAnchor,
  expected: number,
  symbolStartLine?: number,
  allowed: (i: number) => boolean = () => true,
): number | undefined {
  const text = anchor.text;
  if (text) {
    let best: number | undefined;
    let bestScore = -Infinity;
    for (let i = 0; i < lines.length; i++) {
      if (!allowed(i) || lines[i].trim() !== text) {
        continue;
      }
      const ctx = contextScore(lines, i, anchor);
      if (isTrivial(text) && ctx < 2) {
        continue;
      }
      const score = ctx * 1000 - Math.abs(i - expected);
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best !== undefined) {
      return best;
    }
  }
  if (symbolStartLine !== undefined && anchor.symbolOffset !== undefined) {
    const j = symbolStartLine + anchor.symbolOffset;
    if (j >= 0 && j < lines.length && allowed(j) && similarity(lines[j], text) >= 0.6) {
      return j;
    }
  }
  if (text && !isTrivial(text)) {
    let best: number | undefined;
    let bestScore = 0;
    for (let i = Math.max(0, expected - 30); i <= Math.min(lines.length - 1, expected + 30); i++) {
      if (!allowed(i)) {
        continue;
      }
      const sim = similarity(lines[i], text);
      const ctx = contextScore(lines, i, anchor);
      if (!((sim >= 0.75 && ctx >= 1) || (sim >= 0.5 && ctx >= 2) || (sim >= 0.9 && text.length >= 20))) {
        continue;
      }
      const score = sim * 10 + ctx - Math.abs(i - expected) / 100;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    return best;
  }
  return undefined;
}

function matchesOriginalLine(lines: string[], i: number, anchor: BookmarkAnchor): boolean {
  if (i < 0 || i >= lines.length || lines[i].trim() !== anchor.text) {
    return false;
  }
  const at = (j: number) => (j >= 0 && j < lines.length ? lines[j].trim() : undefined);
  const pairs: [string | undefined, string | undefined][] = [
    [anchor.before[1], at(i - 1)],
    [anchor.before[0], at(i - 2)],
    [anchor.after[0], at(i + 1)],
    [anchor.after[1], at(i + 2)],
  ];
  let matched = 0;
  let sameBlanks = true;
  for (const [want, got] of pairs) {
    if (!want) {
      sameBlanks &&= want === '' && !got;
      continue;
    }
    if (got !== want) {
      return false;
    }
    matched++;
  }
  return matched >= 2 || (sameBlanks && !isTrivial(anchor.text) && lines.filter((l) => l.trim() === anchor.text).length === 1);
}

export interface RelocateOptions {
  keepOriginalIfMatches?: boolean;
}

export interface RelocateResult {
  id: string;
  line: number;
  status?: 'lost';
}

export function relocateBookmarks(
  bookmarks: Pick<LineBookmark, 'id' | 'line' | 'anchor' | 'status'>[],
  oldHashes: number[] | undefined,
  newLines: string[],
  symbolStart?: (path: string) => number | undefined,
  options?: RelocateOptions,
): RelocateResult[] {
  const hunks = oldHashes ? diffLines(oldHashes, newLines.map(hashLine)) : [];
  let allowed: ((i: number) => boolean) | undefined;
  if (oldHashes) {
    const fresh = new Uint8Array(newLines.length);
    for (const h of hunks) {
      fresh.fill(1, h.newStart, h.newEnd);
    }
    allowed = (i) => fresh[i] === 1;
  }
  const conflicts = conflictRegions(newLines);
  const last = Math.max(0, newLines.length - 1);
  return bookmarks.map((b) => {
    let line = b.line;
    let expected = b.line;
    let changed = false;
    if (oldHashes) {
      const r = mapLineExpected(b.line, hunks);
      line = r.line;
      expected = r.expected;
      changed = r.changed;
    }
    line = Math.min(Math.max(0, line), last);
    expected = Math.min(Math.max(0, expected), last);
    const a = b.anchor;
    let ok = !changed && (!a || newLines[line]?.trim() === a.text);
    if (!ok && options?.keepOriginalIfMatches && a && matchesOriginalLine(newLines, b.line, a)) {
      line = b.line;
      ok = true;
    }
    if (!ok && a) {
      const sym = a.symbolPath !== undefined ? symbolStart?.(a.symbolPath) : undefined;
      const found = relocate(newLines, a, expected, sym, allowed);
      if (found !== undefined) {
        line = found;
        ok = true;
      }
    }
    if (ok && conflicts.some(([s, e]) => line >= s && line <= e)) {
      ok = false;
    }
    return ok ? { id: b.id, line } : { id: b.id, line, status: 'lost' as const };
  });
}

export interface BranchRelocateResult {
  id: string;
  line: number;
  status?: 'lost' | 'notOnBranch';
  positions?: Record<string, BranchPosition>;
}

export interface BranchRelocateInput {
  bookmarks: (Pick<LineBookmark, 'id' | 'line' | 'anchor' | 'status' | 'positions'> & { hidden?: boolean })[];
  oldHashes: number[];
  newLines: string[];
  switched: boolean;
  prevBranch?: string;
  curBranch?: string;
  curSnapshot?: number[];
  symbolStart?: (path: string) => number | undefined;
}

export function relocateOnBranch(input: BranchRelocateInput): BranchRelocateResult[] {
  const { switched, prevBranch, curBranch, curSnapshot } = input;
  const save = (b: BranchRelocateInput['bookmarks'][number]): Record<string, BranchPosition> | undefined => {
    if (!switched || !prevBranch) {
      return undefined;
    }
    const pos: BranchPosition = { line: b.line };
    if (b.status === 'lost' || b.status === 'notOnBranch') {
      pos.status = b.status;
    }
    return { ...b.positions, [prevBranch]: pos };
  };
  const fromSnapshot = input.bookmarks.filter((b) => !b.hidden && switched && curBranch && curSnapshot && b.positions?.[curBranch]);
  const fromOld = input.bookmarks.filter((b) => !b.hidden && !fromSnapshot.includes(b));
  const found = new Map<string, RelocateResult>();
  for (const r of relocateBookmarks(
    fromSnapshot.map((b) => ({ ...b, line: b.positions![curBranch!].line })),
    curSnapshot,
    input.newLines,
    input.symbolStart,
  )) {
    found.set(r.id, r);
  }
  for (const r of relocateBookmarks(fromOld, input.oldHashes, input.newLines, input.symbolStart, {
    keepOriginalIfMatches: true,
  })) {
    found.set(r.id, r);
  }
  return input.bookmarks.map((b) => {
    const positions = save(b);
    const r = found.get(b.id);
    const out: BranchRelocateResult = r ? { id: b.id, line: r.line } : { id: b.id, line: b.line };
    if (!r) {
      if (b.status === 'lost' || b.status === 'notOnBranch') {
        out.status = b.status;
      }
    } else if (r.status === 'lost') {
      out.status = switched || b.status === 'notOnBranch' ? 'notOnBranch' : 'lost';
    }
    if (positions) {
      out.positions = positions;
    }
    return out;
  });
}
