import * as vscode from 'vscode';
import { SkillTargetId } from '../ai/skillSetup';
import { chooseBookmarkSet, newBookmarkSet, validSetName } from '../bookmarks/sets';
import { cleanBranchRecords, setBranchScope } from '../git/branchCommands';
import { plainOptions, stringArg, stringArrayArg } from '../util/commandArgs';
import { fileGroupKey, isBookmarkNode } from '../util/editorArgs';
import { searchFunctions, searchMarks } from '../views/search';
import { TreeNode } from '../views/tree';
import { CursorSync } from './cursorSync';
import { registerCommand as reg, Services, VIEW_ID } from './services';
import { ViewState } from './viewState';

function setActions(s: Services): vscode.Disposable[] {
  const { store } = s;
  return [
    reg('functionBookmarks.chooseBookmarkSet', (arg?: unknown) =>
      typeof arg === 'string' ? store.setActiveSet(arg ? (validSetName(arg) ?? store.activeSet) : undefined) : chooseBookmarkSet(store),
    ),
    reg('functionBookmarks.chooseBookmarkSetActive', () => chooseBookmarkSet(store)),
    reg('functionBookmarks.showAllBookmarks', () => store.setActiveSet(undefined)),
    reg('functionBookmarks.newBookmarkSet', (arg?: unknown) => newBookmarkSet(store, stringArg(arg))),
    reg('functionBookmarks.switchToTagSet', (arg?: unknown) => {
      const node = arg as TreeNode | undefined;
      if (node?.type === 'bmGroup' && node.by === 'tag' && node.key) {
        store.setActiveSet(node.key);
      }
    }),
  ];
}

function searchActions(s: Services): vscode.Disposable[] {
  const { searchBox, treeView, store, favorites, provider, commands, project, service } = s;
  return [
    reg('functionBookmarks.focusSearch', async () => {
      if (!treeView.visible) {
        await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
      }
      searchBox.open();
    }),
    reg('functionBookmarks.clearSearch', () => searchBox.setQuery('')),
    reg('functionBookmarks.searchToList', () => searchBox.toList()),
    reg('functionBookmarks.searchClearAndClose', () => searchBox.clearAndClose()),
    reg('functionBookmarks.searchBookmarks', () =>
      searchMarks(store, favorites, { hideNotOnBranch: provider.hideNotOnBranch, openFavorite: (fav) => commands.openFavorite(fav) }),
    ),
    reg('functionBookmarks.searchFunctions', () => searchFunctions(project, service, store)),
  ];
}

function branchActions(s: Services, view: ViewState): vscode.Disposable[] {
  const { store, bookmarks, branches, external } = s;
  const scope = (node: TreeNode | undefined, only: boolean) => setBranchScope(store, bookmarks.entryOf(isBookmarkNode(node) ? node : undefined), only);
  return [
    branches.onDidChange(() => view.updateBranchLabel()),
    reg('functionBookmarks.setBookmarkBranchOnly', (node?: TreeNode) => scope(node, true)),
    reg('functionBookmarks.setBookmarkAllBranches', (node?: TreeNode) => scope(node, false)),
    reg('functionBookmarks.hideNotOnBranch', () => view.setHideNotOnBranch(true)),
    reg('functionBookmarks.showNotOnBranch', () => view.setHideNotOnBranch(false)),
    reg('functionBookmarks.cleanBranchRecords', (picked?: unknown) => cleanBranchRecords(store, branches, external, stringArrayArg(picked))),
  ];
}

export function registerViewActions(s: Services, view: ViewState, cursor: CursorSync): vscode.Disposable[] {
  const { store, service, favorites, provider, gutter, ruleTester, skillSetup } = s;
  const sortFile = (arg: unknown, by: 'title' | 'created' | 'line') => {
    const key = fileGroupKey(arg);
    return key ? provider.setFileSort(key, by) : undefined;
  };
  return [
    reg('functionBookmarks.refresh', async () => {
      await store.recheckBroken();
      service.invalidate();
      cursor.forgetReportedErrors();
      void favorites.refresh();
      provider.fire();
      return cursor.refreshNow();
    }),
    store.onDidChange(() => view.updateSources()),
    ...searchActions(s),
    ...branchActions(s, view),
    ...setActions(s),
    reg('functionBookmarks.setUpAiSkill', (arg?: unknown) =>
      skillSetup.run(plainOptions<{ folder?: vscode.WorkspaceFolder; target?: SkillTargetId }>(arg, ['folder', 'target']) ?? {}),
    ),
    reg('functionBookmarks.showBookmarksOnly', () => view.show('bookmarks')),
    reg('functionBookmarks.showAll', () => view.show('all')),
    reg('functionBookmarks.groupBookmarksByTag', () => view.groupBy('tag')),
    reg('functionBookmarks.groupBookmarksByFile', () => view.groupBy('file')),
    reg('functionBookmarks.groupBookmarksBySource', () => view.groupBy('source')),
    reg('functionBookmarks.sortFileBookmarksByTitle', (arg?: unknown) => sortFile(arg, 'title')),
    reg('functionBookmarks.sortFileBookmarksByCreated', (arg?: unknown) => sortFile(arg, 'created')),
    reg('functionBookmarks.sortFileBookmarksByLine', (arg?: unknown) => sortFile(arg, 'line')),
    reg('functionBookmarks.hideBookmarkIcons', () => view.setIconsHidden(true)),
    reg('functionBookmarks.showBookmarkIcons', () => view.setIconsHidden(false)),
    reg('functionBookmarks.toggleBookmarkIcons', () => view.setIconsHidden(!gutter.hidden)),
    reg('functionBookmarks.testDetectionRules', (keep?: unknown) => ruleTester.toggle(keep === true)),
    reg('functionBookmarks.stopTestingDetectionRules', () => ruleTester.stop()),
  ];
}
