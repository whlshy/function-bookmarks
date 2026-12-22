import * as vscode from 'vscode';
import { LineBookmark, makeAnchor, newBookmarkId } from '../bookmarks/model';
import { relocateBookmarks } from '../bookmarks/relocate';
import { findByPath } from '../detection/engine';
import { DetectedSymbol } from '../detection/types';
import { readRemoteUrl } from '../git/branch';
import { SymbolService } from '../symbols/symbolService';
import { ShareDeps } from './exporter';
import { applyImport, decodeHashes, existingCounts, ExportedBookmark, ExportFile, ImportExtras, ImportMode, normalizeRemote } from './format';
import { findPresentFiles, missingFilesDetail, numbersInOtherFolders, Placement, readTargetFile, symbolStartIn, TargetFile } from './importFiles';

export interface ImportResult {
  author: string;
  imported: number;
  lost: number;
  missingFiles: number;
  mode: ImportMode;
  skippedNumbers: number;
}

export interface SharedImportOptions {
  author?: string;
  mode?: ImportMode;
  confirmed?: boolean;
}

async function confirmRepository(deps: ShareDeps, folder: vscode.WorkspaceFolder, remote: string | undefined): Promise<boolean> {
  if (!remote) {
    return true;
  }
  const gitDir = await deps.branches.gitDirOf(folder);
  const local = gitDir ? normalizeRemote(await readRemoteUrl(gitDir)) : undefined;
  const theirs = normalizeRemote(remote);
  if (!local || !theirs || local === theirs) {
    return true;
  }
  const go = vscode.l10n.t('Import anyway');
  const pick = await vscode.window.showWarningMessage(
    vscode.l10n.t('These bookmarks were exported from another repository ({0}).', theirs),
    { modal: true },
    go,
  );
  return pick === go;
}

async function askAuthor(suggested: string): Promise<string | undefined> {
  const input = await vscode.window.showInputBox({
    title: vscode.l10n.t('Who are these bookmarks from?'),
    prompt: vscode.l10n.t('A source note, e.g. alex.chen. Bookmarks with the same note are treated as one source and can be filtered.'),
    value: suggested,
    validateInput: (v) => (v.trim() ? undefined : vscode.l10n.t('Enter a source note.')),
  });
  return input?.trim();
}

async function confirmMode(count: number, author: string, missing: number, before: Map<string, number>): Promise<ImportMode | undefined> {
  const replace = vscode.l10n.t('Replace');
  const merge = vscode.l10n.t('Merge');
  const ok = vscode.l10n.t('Import');
  const previous = [...before.values()].reduce((a, b) => a + b, 0);
  const detail = [
    missingFilesDetail(missing),
    previous
      ? vscode.l10n.t('{0} bookmarks from {1} were imported before. Replace: remove them and use these. Merge: update the same bookmarks and add new ones.', previous, [...before.keys()].join(', '))
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  const pick = await vscode.window.showInformationMessage(
    vscode.l10n.t('Import {0} bookmarks from {1}?', count, author),
    { modal: true, detail: detail || undefined },
    ...(previous ? [replace, merge] : [ok]),
  );
  if (!pick) {
    return undefined;
  }
  return pick === merge ? 'merge' : 'replace';
}

function placeByLine(bookmarks: ExportedBookmark[], lines: string[], symbols: DetectedSymbol[], hashes: number[] | undefined): Map<string, Placement> {
  const placed = new Map<string, Placement>();
  const relocate = (list: ExportedBookmark[], oldHashes: number[] | undefined) => {
    const input = list.map((b) => ({ id: b.id, line: b.line, anchor: b.anchor }));
    for (const r of relocateBookmarks(input, oldHashes, lines, symbolStartIn(symbols))) {
      placed.set(r.id, { line: r.line, lost: r.status === 'lost' });
    }
  };
  const keepLine = (list: ExportedBookmark[], lost: boolean) =>
    list.forEach((b) => placed.set(b.id, { line: Math.min(b.line, Math.max(0, lines.length - 1)), lost }));
  const flagged = bookmarks.filter((b) => b.status);
  const normal = bookmarks.filter((b) => !b.status);
  relocate(flagged.filter((b) => b.anchor), undefined);
  keepLine(flagged.filter((b) => !b.anchor), true);
  relocate(normal.filter((b) => b.anchor || hashes), hashes);
  keepLine(normal.filter((b) => !b.anchor && !hashes), false);
  return placed;
}

function place(bookmarks: ExportedBookmark[], target: TargetFile, hashes: number[] | undefined): Map<string, Placement> {
  const placed = new Map<string, Placement>();
  const rest: ExportedBookmark[] = [];
  for (const b of bookmarks) {
    const sym = b.kind === 'symbol' && b.path ? findByPath(target.symbols, b.path, b.symbolKind) : undefined;
    if (sym) {
      placed.set(b.id, { line: sym.nameLine, lost: false });
    } else {
      rest.push(b);
    }
  }
  return target.lines ? new Map([...placed, ...placeByLine(rest, target.lines, target.symbols, hashes)]) : placed;
}

function toBookmark(b: ExportedBookmark, p: Placement, target: TargetFile, source: NonNullable<LineBookmark['source']>): LineBookmark {
  const out: LineBookmark = {
    id: newBookmarkId(),
    file: b.file,
    line: p.line,
    source,
    createdAt: b.createdAt ?? source.importedAt,
    ...(b.label ? { label: b.label } : {}),
    ...(b.tags?.length ? { tags: b.tags } : {}),
    ...(b.note ? { note: b.note } : {}),
    ...(b.number ? { number: b.number } : {}),
    ...(b.color ? { color: b.color } : {}),
    ...(b.kind === 'symbol' && b.path ? { symbol: { path: b.path, kind: b.symbolKind ?? 'function' } } : {}),
    ...(p.lost ? { status: 'lost' as const } : {}),
  };
  if (target.lines && !p.lost && p.line < target.lines.length) {
    const path = out.symbol?.path ?? b.anchor?.symbolPath;
    const sym = path ? findByPath(target.symbols, path, out.symbol?.kind) : undefined;
    out.anchor = makeAnchor(target.lines, p.line, sym?.path ?? path, sym?.startLine);
  } else if (b.anchor) {
    out.anchor = b.anchor;
  }
  return out;
}

async function createBookmarks(
  deps: ShareDeps,
  service: SymbolService,
  folder: vscode.WorkspaceFolder,
  parsed: ExportFile,
  present: ReadonlySet<string>,
  authorOf: (b: ExportedBookmark) => string,
): Promise<LineBookmark[]> {
  const importId = newBookmarkId();
  const importedAt = new Date().toISOString();
  const created: LineBookmark[] = [];
  for (const file of new Set(parsed.bookmarks.map((b) => b.file))) {
    const inFile = parsed.bookmarks.filter((b) => b.file === file);
    const needSymbols = inFile.some((b) => b.kind === 'symbol' || b.anchor?.symbolPath);
    const target: TargetFile = present.has(file)
      ? await readTargetFile(service, deps.store.uriOf(folder, file), needSymbols)
      : { lines: undefined, symbols: [] };
    const hashes = parsed.files?.[file]?.hashes;
    const placed = place(inFile, target, hashes ? decodeHashes(hashes) : undefined);
    for (const b of inFile) {
      created.push(toBookmark(b, placed.get(b.id) ?? { line: b.line, lost: true }, target, { author: authorOf(b), importId, originalId: b.id, importedAt }));
    }
  }
  return created;
}

export async function importShared(
  deps: ShareDeps,
  service: SymbolService,
  folder: vscode.WorkspaceFolder,
  parsed: ExportFile,
  options: SharedImportOptions,
): Promise<ImportResult | undefined> {
  if (!options.confirmed && !(await confirmRepository(deps, folder, parsed.repo?.remote))) {
    return undefined;
  }
  const author = options.author?.trim() || (await askAuthor(parsed.exportedBy));
  if (!author) {
    return undefined;
  }
  const authorOf = (b: ExportedBookmark) => b.author ?? author;
  const authors = [...new Set(parsed.bookmarks.map(authorOf))];
  const present = await findPresentFiles(deps.store, folder, new Set(parsed.bookmarks.map((b) => b.file)));
  const missing = parsed.bookmarks.filter((b) => !present.has(b.file)).length;
  const current = deps.store.allBookmarks({ includeHidden: true }).filter((e) => e.folder.uri.toString() === folder.uri.toString());
  const before = existingCounts({ version: 1, symbols: [], bookmarks: current.map((e) => e.bookmark) }, authors);
  const mode = options.confirmed ? (options.mode ?? 'replace') : await confirmMode(parsed.bookmarks.length, author, missing, before);
  if (!mode) {
    return undefined;
  }

  const created = await createBookmarks(deps, service, folder, parsed, present, authorOf);
  let skippedNumbers = 0;
  const extras: ImportExtras = {
    usedNumbers: numbersInOtherFolders(deps.store, folder),
    tagColors: parsed.tagColors,
    coloredTags: [...deps.store.tagColors().keys()],
    onNumbersSkipped: (n) => (skippedNumbers = n),
  };
  if (!(await deps.store.update(folder, (d) => applyImport(d, created, mode, extras)))) {
    return undefined;
  }
  deps.store.showSources(authors);
  const lost = created.filter((b) => b.status === 'lost').length;
  const done = lost
    ? vscode.l10n.t('Imported {0} bookmarks from {1} ({2} need checking).', created.length, author, lost)
    : vscode.l10n.t('Imported {0} bookmarks from {1}.', created.length, author);
  void vscode.window.showInformationMessage(
    skippedNumbers ? `${done} ${vscode.l10n.t('{0} number(s) are already in use by your bookmarks and were not imported.', skippedNumbers)}` : done,
  );
  return { author, imported: created.length, lost, missingFiles: missing, mode, skippedNumbers };
}
