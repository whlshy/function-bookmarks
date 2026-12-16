import * as vscode from 'vscode';
import { BookmarkCommands } from '../bookmarks/commands';
import { WorkspaceStorageChoice } from '../config';
import { BranchService } from '../git/branchService';
import { MarkStore } from '../storage/store';
import { FavoritesModel } from '../symbols/favorites';
import { SymbolService } from '../symbols/symbolService';
import { oneOf, plainOptions, stringArg, stringArrayArg } from '../util/commandArgs';
import { isBookmarkNode, sourceArg } from '../util/editorArgs';
import type { BmGroupNode, TreeNode } from '../views/tree';
import { exportBookmarks, ExportOptions } from './exporter';
import { importBookmarks, ImportOptions } from './importer';
import { deleteSource, filterSources, makeMine, renameSource } from './sources';

const EXPORT_OPTION_KEYS = ['folder', 'scope', 'includeImported', 'format', 'includeCode', 'target'] as const satisfies readonly (keyof ExportOptions)[];
const IMPORT_OPTION_KEYS = ['text', 'uri', 'from', 'folder', 'author', 'mode', 'confirmed'] as const satisfies readonly (keyof ImportOptions)[];
const STORAGE_CHOICES: readonly WorkspaceStorageChoice[] = ['file', 'workspaceState', 'setting'];

export interface ShareCommandDeps {
  store: MarkStore;
  favorites: FavoritesModel;
  branches: BranchService;
  service: SymbolService;
  bookmarks: BookmarkCommands;
}

export function registerShareCommands(deps: ShareCommandDeps): vscode.Disposable[] {
  const { store, service, bookmarks } = deps;
  const shareDeps = { store: deps.store, favorites: deps.favorites, branches: deps.branches, service: deps.service };
  const reg = (id: string, fn: (...args: any[]) => unknown) => vscode.commands.registerCommand(id, fn);
  return [
    reg('functionBookmarks.exportBookmarks', (arg?: unknown, extra?: unknown) => {
      if (arg instanceof vscode.Uri) {
        return exportBookmarks(shareDeps, plainOptions<ExportOptions>(extra, EXPORT_OPTION_KEYS) ?? {}, arg);
      }
      return exportBookmarks(shareDeps, plainOptions<ExportOptions>(arg, EXPORT_OPTION_KEYS) ?? {});
    }),
    reg('functionBookmarks.exportFileBookmarks', (arg?: unknown, extra?: unknown) => {
      const g = arg as Partial<BmGroupNode> | undefined;
      const uri = g?.type === 'bmGroup' && g.by === 'file' && g.uri instanceof vscode.Uri ? g.uri : undefined;
      const opts = plainOptions<ExportOptions>(extra, EXPORT_OPTION_KEYS) ?? {};
      return uri ? exportBookmarks(shareDeps, opts, uri) : exportBookmarks(shareDeps, opts);
    }),
    reg('functionBookmarks.importBookmarks', (arg?: unknown) =>
      importBookmarks(shareDeps, service, arg instanceof vscode.Uri ? { uri: arg } : (plainOptions<ImportOptions>(arg, IMPORT_OPTION_KEYS) ?? {})),
    ),
    reg('functionBookmarks.chooseStorage', (choice?: unknown) => store.chooseStorage(oneOf(choice, STORAGE_CHOICES))),
    reg('functionBookmarks.filterBookmarkSources', (hidden?: unknown) => filterSources(store, stringArrayArg(hidden))),
    reg('functionBookmarks.filterBookmarkSourcesActive', () => filterSources(store)),
    reg('functionBookmarks.deleteBookmarkSource', (arg?: unknown, confirmed?: unknown) => deleteSource(store, sourceArg(arg), confirmed === true)),
    reg('functionBookmarks.renameBookmarkSource', (arg?: unknown, newName?: unknown) => renameSource(store, sourceArg(arg), stringArg(newName))),
    reg('functionBookmarks.makeBookmarkMine', (node?: TreeNode) => makeMine(store, bookmarks.entryOf(isBookmarkNode(node) ? node : undefined))),
  ];
}
