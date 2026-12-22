import * as path from 'path';
import * as vscode from 'vscode';
import { decodeFileBytes } from '../util/fileText';
import { languageForPath } from '../util/paths';
import { uriKey } from '../util/uris';
import { diffLines, hashLine, splitLines } from './relocate';

const MAX_RENAME_COMPARE_BYTES = 2 * 1024 * 1024;
const RECENT_MS = 120_000;
const MAX_RECENT = 500;
const DROP_OLDEST = 100;
const MAX_CANDIDATES = 30;
const MIN_COMMON_RATIO = 0.6;

export function hashText(text: string): number[] {
  return splitLines(text).map(hashLine);
}

export function sameHashes(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((h, i) => h === b[i]);
}

export function commonRatio(a: number[], b: number[]): number {
  const max = Math.max(a.length, b.length);
  if (!max) {
    return 1;
  }
  const removed = diffLines(a, b).reduce((n, h) => n + (h.oldEnd - h.oldStart), 0);
  return (a.length - removed) / max;
}

export class RenameDetector {
  private recentCreates = new Map<string, { uri: vscode.Uri; at: number }>();

  noteCreated(uri: vscode.Uri): void {
    if (uri.scheme !== 'file') {
      return;
    }
    this.recentCreates.set(uriKey(uri), { uri, at: Date.now() });
    if (this.recentCreates.size > MAX_RECENT) {
      const oldest = [...this.recentCreates.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, DROP_OLDEST);
      oldest.forEach(([k]) => this.recentCreates.delete(k));
    }
  }

  async find(uri: vscode.Uri, old: number[], hasBookmarks: (candidate: vscode.Uri) => boolean): Promise<vscode.Uri | undefined> {
    const now = Date.now();
    const ext = path.posix.extname(uri.path);
    const base = path.posix.basename(uri.path);
    const candidates = [...this.recentCreates.values()]
      .filter((c) => now - c.at < RECENT_MS && uriKey(c.uri) !== uriKey(uri) && path.posix.extname(c.uri.path) === ext)
      .sort((a, b) => Number(path.posix.basename(b.uri.path) === base) - Number(path.posix.basename(a.uri.path) === base) || b.at - a.at)
      .slice(0, MAX_CANDIDATES);
    let best: vscode.Uri | undefined;
    let bestScore = MIN_COMMON_RATIO;
    for (const c of candidates) {
      if (hasBookmarks(c.uri)) {
        continue;
      }
      let text: string | undefined;
      try {
        if ((await vscode.workspace.fs.stat(c.uri)).size > MAX_RENAME_COMPARE_BYTES) {
          continue;
        }
        const bytes = await vscode.workspace.fs.readFile(c.uri);
        text = await decodeFileBytes(bytes, c.uri, undefined, languageForPath(c.uri.path));
      } catch {
        continue;
      }
      if (text === undefined) {
        continue;
      }
      const score = commonRatio(old, hashText(text));
      if (score >= bestScore) {
        bestScore = score;
        best = c.uri;
      }
    }
    return best;
  }
}
