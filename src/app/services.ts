import * as vscode from 'vscode';
import { SkillSetup } from '../ai/skillSetup';
import { BookmarkCommands } from '../bookmarks/commands';
import { BookmarkExtras } from '../bookmarks/extras';
import { ExternalChangeWatcher } from '../bookmarks/externalWatcher';
import { BookmarkRemovalUndo } from '../bookmarks/removalUndo';
import { Commands } from '../commands';
import { BranchService } from '../git/branchService';
import { MarkStore } from '../storage/store';
import { FavoritesModel } from '../symbols/favorites';
import { ProjectFiles } from '../symbols/projectFiles';
import { SymbolService } from '../symbols/symbolService';
import { FavoriteGutter } from '../views/gutter';
import { NoteEditor } from '../views/noteEditor';
import { RuleTester } from '../views/ruleTester';
import { BookmarkSearchBox } from '../views/searchBox';
import { FunctionTreeProvider, TreeNode } from '../views/tree';

export const VIEW_ID = 'functionBookmarks.tree';

export interface Services {
  store: MarkStore;
  service: SymbolService;
  favorites: FavoritesModel;
  project: ProjectFiles;
  provider: FunctionTreeProvider;
  treeView: vscode.TreeView<TreeNode>;
  commands: Commands;
  bookmarks: BookmarkCommands;
  extras: BookmarkExtras;
  removalUndo: BookmarkRemovalUndo;
  notes: NoteEditor;
  branches: BranchService;
  external: ExternalChangeWatcher;
  gutter: FavoriteGutter;
  ruleTester: RuleTester;
  searchBox: BookmarkSearchBox;
  skillSetup: SkillSetup;
}

export function registerCommand(id: string, fn: (...args: any[]) => unknown): vscode.Disposable {
  return vscode.commands.registerCommand(id, fn);
}

export function setContext(name: string, value: unknown): Thenable<unknown> {
  return vscode.commands.executeCommand('setContext', `functionBookmarks.${name}`, value);
}
