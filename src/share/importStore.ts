import * as vscode from 'vscode';
import { LineBookmark, makeAnchor, visibleOnBranch } from '../bookmarks/model';
import { relocateBookmarks } from '../bookmarks/relocate';
import { findByPath } from '../detection/engine';
import { dedupeStoreNumbers, favorites, hasStoreData, mergeStoreData, StoreData, SymbolMark } from '../storage/marks';
import { reconcileFile } from '../storage/reconcile';
import { SymbolService } from '../symbols/symbolService';
import { ShareDeps } from './exporter';
import { ImportMode } from './format';
import { findPresentFiles, missingFilesDetail, numbersInOtherFolders, Placement, readTargetFile, symbolStartIn, TargetFile } from './importFiles';

export interface StoreImportResult {
  format: 'store';
  imported: number;
  lost: number;
  missingFiles: number;
  mode: ImportMode;
  hiddenOnBranch?: number;
  tagColors?: number;
  alreadyActive?: boolean;
}

interface Incoming {
  data: StoreData;
  visible: LineBookmark[];
  hidden: LineBookmark[];
  files: string[];
  present: Set<string>;
  missing: number;
  tagColors: number;
  tagColorsOnly: boolean;
}

interface Relocated {
  symbols: SymbolMark[];
  bookmarks: LineBookmark[];
  lost: number;
}

const countOf = (d: StoreData) => favorites(d).length + d.bookmarks.length || d.symbols.length;

async function inspect(deps: ShareDeps, folder: vscode.WorkspaceFolder, data: StoreData): Promise<Incoming> {
  const branch = deps.store.branchOf(folder);
  const visible = data.bookmarks.filter((b) => visibleOnBranch(b, branch));
  const files = [...new Set([...data.symbols.map((m) => m.file), ...visible.map((b) => b.file)])];
  const present = await findPresentFiles(deps.store, folder, files);
  const tagColors = Object.keys(data.tagColors ?? {}).length;
  return {
    data,
    visible,
    hidden: data.bookmarks.filter((b) => !visibleOnBranch(b, branch)),
    files,
    present,
    missing: [...favorites(data), ...visible].filter((m) => !present.has(m.file)).length,
    tagColors,
    tagColorsOnly: countOf(data) === 0 && tagColors > 0,
  };
}

async function confirmMode(incoming: Incoming, hasExisting: boolean, preferred: ImportMode): Promise<ImportMode | undefined> {
  const merge = vscode.l10n.t('Merge');
  const replace = vscode.l10n.t('Replace');
  const ok = vscode.l10n.t('Import');
  const existingDetail = hasExisting
    ? vscode.l10n.t(
        'This workspace already has bookmarks. Merge: keep existing bookmarks and add new ones. Replace: overwrite existing bookmarks with this file.',
      )
    : incoming.tagColorsOnly
      ? ''
      : vscode.l10n.t('They are added as your own bookmarks; any bookmarks from other sources in the file are kept as-is.');
  const detail = [
    missingFilesDetail(incoming.missing),
    incoming.hidden.length
      ? vscode.l10n.t('{0} of them are limited to another branch and will be hidden until you switch to that branch.', incoming.hidden.length)
      : '',
    existingDetail,
  ]
    .filter(Boolean)
    .join('\n\n');
  const title = incoming.tagColorsOnly
    ? vscode.l10n.t('Import {0} tag color(s) from this Function Bookmarks file?', incoming.tagColors)
    : vscode.l10n.t('Import {0} bookmarks from this Function Bookmarks file?', countOf(incoming.data));
  const pick = await vscode.window.showInformationMessage(
    title,
    { modal: true, detail: detail || undefined },
    ...(hasExisting ? [merge, replace] : [ok]),
  );
  if (!pick) {
    return undefined;
  }
  if (!hasExisting) {
    return preferred;
  }
  return pick === replace ? 'replace' : 'merge';
}

function placeLineBookmarks(bookmarks: LineBookmark[], lines: string[], symbols: TargetFile['symbols']): Map<string, Placement> {
  const placed = new Map<string, Placement>();
  const byLine: LineBookmark[] = [];
  for (const b of bookmarks) {
    const sym = b.symbol ? findByPath(symbols, b.symbol.path, b.symbol.kind) : undefined;
    if (sym) {
      placed.set(b.id, { line: sym.nameLine, lost: false });
    } else {
      byLine.push(b);
    }
  }
  for (const r of relocateBookmarks(byLine.filter((b) => b.anchor), undefined, lines, symbolStartIn(symbols))) {
    placed.set(r.id, { line: r.line, lost: r.status === 'lost' });
  }
  for (const b of byLine.filter((x) => !x.anchor)) {
    const inFile = b.line < lines.length;
    placed.set(b.id, { line: inFile ? b.line : Math.max(0, lines.length - 1), lost: !inFile });
  }
  return placed;
}

function withoutPosition(positions: LineBookmark['positions'], branch: string | undefined): LineBookmark['positions'] {
  if (!positions || !branch) {
    return positions;
  }
  const rest = Object.entries(positions).filter(([name]) => name !== branch);
  return rest.length ? Object.fromEntries(rest) : undefined;
}

function moveBookmark(b: LineBookmark, p: Placement, file: { lines: string[]; symbols: TargetFile['symbols'] }, branch: string | undefined): LineBookmark {
  const next: LineBookmark = { ...b, line: p.line };
  const positions = withoutPosition(b.positions, branch);
  if (positions) {
    next.positions = positions;
  } else {
    delete next.positions;
  }
  if (p.lost) {
    next.status = 'lost';
    return next;
  }
  delete next.status;
  if (p.line < file.lines.length) {
    const path = next.symbol?.path ?? next.anchor?.symbolPath;
    const sym = path ? findByPath(file.symbols, path, next.symbol?.kind) : undefined;
    next.anchor = makeAnchor(file.lines, p.line, sym?.path ?? path, sym?.startLine);
  }
  return next;
}

async function relocateAll(deps: ShareDeps, service: SymbolService, folder: vscode.WorkspaceFolder, incoming: Incoming): Promise<Relocated> {
  const branch = deps.store.branchOf(folder);
  let symbols = [...incoming.data.symbols];
  const bookmarks: LineBookmark[] = incoming.hidden.map((b) => ({ ...b }));
  let lost = 0;
  for (const file of incoming.files) {
    const inFile = incoming.visible.filter((b) => b.file === file);
    const marks = symbols.filter((m) => m.file === file);
    const needSymbols = marks.length > 0 || inFile.some((b) => b.symbol || b.anchor?.symbolPath);
    const target: TargetFile = incoming.present.has(file)
      ? await readTargetFile(service, deps.store.uriOf(folder, file), needSymbols)
      : { lines: undefined, symbols: [] };
    const { lines } = target;
    if (!lines) {
      lost += marks.filter((m) => m.favorite).length + inFile.length;
      bookmarks.push(...inFile.map((b) => ({ ...b, status: 'lost' as const })));
      continue;
    }
    if (marks.length) {
      symbols = reconcileFile({ version: 1, symbols, bookmarks: [] }, file, target.symbols).symbols;
      lost += symbols.filter((m) => m.file === file && m.favorite && !findByPath(target.symbols, m.path, m.kind)).length;
    }
    const placed = placeLineBookmarks(inFile, lines, target.symbols);
    for (const b of inFile) {
      const moved = moveBookmark(b, placed.get(b.id) ?? { line: b.line, lost: true }, { lines, symbols: target.symbols }, branch);
      lost += moved.status === 'lost' ? 1 : 0;
      bookmarks.push(moved);
    }
  }
  return { symbols, bookmarks, lost };
}

function doneMessage(imported: number, lost: number, incoming: Incoming): string {
  const hidden = incoming.hidden.length;
  if (incoming.tagColorsOnly) {
    return vscode.l10n.t('Imported {0} tag color(s).', incoming.tagColors);
  }
  if (lost && hidden) {
    return vscode.l10n.t('Imported {0} bookmarks ({1} need checking, {2} hidden on this branch).', imported, lost, hidden);
  }
  if (hidden) {
    return vscode.l10n.t('Imported {0} bookmarks ({1} hidden on this branch).', imported, hidden);
  }
  return lost ? vscode.l10n.t('Imported {0} bookmarks ({1} need checking).', imported, lost) : vscode.l10n.t('Imported {0} bookmarks.', imported);
}

export async function importStoreData(
  deps: ShareDeps,
  service: SymbolService,
  folder: vscode.WorkspaceFolder,
  data: StoreData,
  options: { mode?: ImportMode; confirmed?: boolean },
  sourceUri?: vscode.Uri,
): Promise<StoreImportResult | undefined> {
  if (!hasStoreData(data)) {
    void vscode.window.showInformationMessage(vscode.l10n.t('There are no bookmarks to import.'));
    return undefined;
  }
  const incoming = await inspect(deps, folder, data);
  const hasExisting = deps.store.hasData(folder);
  const preferred = options.mode ?? (hasExisting ? 'merge' : 'replace');
  const mode = options.confirmed ? preferred : await confirmMode(incoming, hasExisting, preferred);
  if (!mode) {
    return undefined;
  }

  const { symbols, bookmarks, lost } = await relocateAll(deps, service, folder, incoming);
  const relocated: StoreData = { version: 1, symbols, bookmarks, ...(data.tagColors ? { tagColors: data.tagColors } : {}) };
  const otherNumbers = numbersInOtherFolders(deps.store, folder);
  const saved = await deps.store.update(folder, (cur) =>
    mode === 'merge' ? mergeStoreData(cur, relocated, otherNumbers) : dedupeStoreNumbers(relocated, otherNumbers),
  );
  if (!saved) {
    return undefined;
  }
  await deps.store.markOppositeHandledIfMatches(folder, data, sourceUri);
  const authors = [...new Set(bookmarks.flatMap((b) => (b.source?.author ? [b.source.author] : [])))];
  if (authors.length) {
    deps.store.showSources(authors);
  }

  const imported = countOf(relocated);
  void vscode.window.showInformationMessage(doneMessage(imported, lost, incoming));
  return {
    format: 'store',
    imported,
    lost,
    missingFiles: incoming.missing,
    mode,
    ...(incoming.hidden.length ? { hiddenOnBranch: incoming.hidden.length } : {}),
    ...(incoming.tagColors ? { tagColors: incoming.tagColors } : {}),
  };
}
