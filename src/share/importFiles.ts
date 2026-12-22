import * as vscode from 'vscode';
import { splitLines } from '../bookmarks/relocate';
import { findByPath } from '../detection/engine';
import { DetectedSymbol } from '../detection/types';
import { MarkStore } from '../storage/store';
import { loadSource } from '../symbols/documentSource';
import { SymbolService } from '../symbols/symbolService';
import { uriKey } from '../util/uris';

export interface TargetFile {
  lines: string[] | undefined;
  symbols: DetectedSymbol[];
}

export interface Placement {
  line: number;
  lost: boolean;
}

export async function fileExists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

export async function findPresentFiles(store: MarkStore, folder: vscode.WorkspaceFolder, files: Iterable<string>): Promise<Set<string>> {
  const present = new Set<string>();
  for (const file of files) {
    if (await fileExists(store.uriOf(folder, file))) {
      present.add(file);
    }
  }
  return present;
}

export async function readTargetFile(service: SymbolService, uri: vscode.Uri, withSymbols: boolean): Promise<TargetFile> {
  const src = await loadSource(uri);
  if (!src) {
    return { lines: undefined, symbols: [] };
  }
  const symbols = withSymbols ? await service.getForSource(src).then((f) => f.symbols, () => []) : [];
  return { lines: splitLines(src.text), symbols };
}

export function symbolStartIn(symbols: DetectedSymbol[]): (path: string) => number | undefined {
  return (path) => findByPath(symbols, path)?.startLine;
}

export function numbersInOtherFolders(store: MarkStore, folder: vscode.WorkspaceFolder): Set<number> {
  const target = uriKey(folder.uri);
  const entries = [
    ...store.allBookmarks({ includeHidden: true }).map((e) => ({ folder: e.folder, number: e.bookmark.number })),
    ...store.allFavorites().map((e) => ({ folder: e.folder, number: e.mark.number })),
  ];
  return new Set(entries.flatMap((e) => (e.number && uriKey(e.folder.uri) !== target ? [e.number] : [])));
}

export function missingFilesDetail(count: number): string {
  return count
    ? vscode.l10n.t('{0} of them are in files that do not exist in this project; they are kept and marked as needs checking.', count)
    : '';
}
