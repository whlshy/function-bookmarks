import * as vscode from 'vscode';
import { parseAlefragnani } from '../bookmarks/alefragnani';
import { AlefragnaniImportResult, importAlefragnaniItems } from '../bookmarks/importAlefragnani';
import { BOOKMARKS_FILE } from '../storage/gitExclude';
import { parseStoreFileImport } from '../storage/marks';
import { SymbolService } from '../symbols/symbolService';
import { stripBom } from '../util/bom';
import { ShareDeps } from './exporter';
import { ImportMode, parseExport } from './format';
import { fileExists } from './importFiles';
import { ImportResult, importShared } from './importShared';
import { importStoreData, StoreImportResult } from './importStore';

export type { ImportResult, StoreImportResult };

export interface ImportOptions {
  text?: string;
  uri?: vscode.Uri;
  from?: 'file' | 'clipboard';
  folder?: vscode.WorkspaceFolder;
  author?: string;
  mode?: ImportMode;
  confirmed?: boolean;
}

type AnyImportResult = ImportResult | StoreImportResult | AlefragnaniImportResult;

async function readText(deps: ShareDeps, options: ImportOptions): Promise<{ text: string; uri?: vscode.Uri } | undefined> {
  if (options.text !== undefined) {
    return { text: options.text };
  }
  let from = options.from;
  let uri = options.uri;
  if (!uri && !from) {
    const file = vscode.l10n.t('From a file…');
    const pick = await vscode.window.showQuickPick([file, vscode.l10n.t('From the clipboard')], { title: vscode.l10n.t('Import bookmarks') });
    if (!pick) {
      return undefined;
    }
    from = pick === file ? 'file' : 'clipboard';
  }
  if (!uri && from === 'clipboard') {
    return { text: await vscode.env.clipboard.readText() };
  }
  if (!uri) {
    let defaultUri = vscode.workspace.workspaceFolders?.[0]?.uri;
    const candidates =
      deps.store.effectiveStorageMode() === 'workspaceState'
        ? [BOOKMARKS_FILE.split('/'), ['.vscode', 'bookmarks.json']]
        : [['.vscode', 'bookmarks.json']];
    outer: for (const parts of candidates) {
      for (const f of vscode.workspace.workspaceFolders ?? []) {
        const u = vscode.Uri.joinPath(f.uri, ...parts);
        if (await fileExists(u)) {
          defaultUri = u;
          break outer;
        }
      }
    }
    const picked = await vscode.window.showOpenDialog({
      canSelectMany: false,
      defaultUri,
      filters: { 'Function Bookmarks': ['json'] },
      title: vscode.l10n.t('Import bookmarks'),
    });
    uri = picked?.[0];
  }
  if (!uri) {
    return undefined;
  }
  return { text: new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)), uri };
}

async function pickFolder(options: ImportOptions, uri: vscode.Uri | undefined): Promise<vscode.WorkspaceFolder | undefined> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const known = options.folder ?? (uri && vscode.workspace.getWorkspaceFolder(uri));
  if (known || folders.length <= 1) {
    return known ?? folders[0];
  }
  return vscode.window.showWorkspaceFolderPick({ placeHolder: vscode.l10n.t('Import into which folder?') });
}

async function importOtherFormat(
  deps: ShareDeps,
  service: SymbolService,
  options: ImportOptions,
  text: string,
  uri: vscode.Uri | undefined,
): Promise<AnyImportResult | undefined | 'unknown'> {
  const storeData = parseStoreFileImport(text);
  if (storeData) {
    const folder = await pickFolder(options, uri);
    if (!folder) {
      return undefined;
    }
    if (uri && deps.store.isActiveBookmarksFile(folder, uri)) {
      void vscode.window.showInformationMessage(
        vscode.l10n.t('This file is already the active bookmarks file for this workspace. No import is needed.'),
      );
      return { format: 'store', imported: 0, lost: 0, missingFiles: 0, mode: 'merge', alreadyActive: true };
    }
    return importStoreData(deps, service, folder, storeData, options, uri);
  }
  const items = parseAlefragnani(JSON.parse(text));
  if (!items.length) {
    return 'unknown';
  }
  const folder = await pickFolder(options, uri);
  return folder && importAlefragnaniItems(deps.store, service, folder, items, options.confirmed);
}

export async function importBookmarks(deps: ShareDeps, service: SymbolService, options: ImportOptions = {}): Promise<AnyImportResult | undefined> {
  const input = await readText(deps, options);
  if (input === undefined) {
    return undefined;
  }
  const text = stripBom(input.text);
  const parsed = parseExport(text);
  if ('error' in parsed) {
    const result = parsed.error === 'format' ? await importOtherFormat(deps, service, options, text, input.uri) : 'unknown';
    if (result !== 'unknown') {
      return result;
    }
    void vscode.window.showErrorMessage(
      parsed.error === 'json'
        ? vscode.l10n.t('This is not valid JSON.')
        : vscode.l10n.t('This file does not match the Function Bookmarks bookmark format.'),
    );
    return undefined;
  }
  if (!parsed.bookmarks.length) {
    void vscode.window.showInformationMessage(vscode.l10n.t('There are no bookmarks to import.'));
    return undefined;
  }
  const folder = await pickFolder(options, input.uri);
  return folder && importShared(deps, service, folder, parsed, options);
}
