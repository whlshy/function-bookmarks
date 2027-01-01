import * as vscode from 'vscode';
import type { ExternalChangeWatcher } from '../bookmarks/externalWatcher';
import { updateBookmark } from '../storage/marks';
import { BookmarkEntry, MarkStore } from '../storage/store';
import { BranchService } from './branchService';

export async function setBranchScope(store: MarkStore, entry: BookmarkEntry | undefined, branchOnly: boolean): Promise<void> {
  if (!entry) {
    void vscode.window.showInformationMessage(vscode.l10n.t('There is no bookmark on this line.'));
    return;
  }
  const branch = store.branchOf(entry.folder);
  if (branchOnly && !branch) {
    void vscode.window.showInformationMessage(
      vscode.l10n.t('Not on a git branch (not a git repository, or a commit is checked out directly).'),
    );
    return;
  }
  await store.update(entry.folder, (d) =>
    updateBookmark(d, entry.bookmark.id, (b) => {
      if (branchOnly) {
        b.scope = 'branch';
        b.homeBranch = branch;
      } else {
        delete b.scope;
        delete b.homeBranch;
      }
      return b;
    }),
  );
}

function nothingToClean(branches: BranchService): string {
  const isAway = (vscode.workspace.workspaceFolders ?? []).some((folder) => branches.isAway(folder));
  return isAway
    ? vscode.l10n.t("Can't reach the project folder. Bookmarks will be updated once it is available again.")
    : vscode.l10n.t('No records of deleted branches.');
}

export async function cleanBranchRecords(
  store: MarkStore,
  branches: BranchService,
  external: ExternalChangeWatcher,
  picked?: string[],
): Promise<string[]> {
  const stale = new Map<string, vscode.WorkspaceFolder[]>();
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    const existing = await branches.existingBranches(folder);
    if (!existing) {
      continue;
    }
    const used = new Set<string>();
    for (const e of store.allBookmarks({ includeHidden: true })) {
      if (e.folder !== folder) {
        continue;
      }
      Object.keys(e.bookmark.positions ?? {}).forEach((n) => used.add(n));
      if (e.bookmark.homeBranch) {
        used.add(e.bookmark.homeBranch);
      }
    }
    external.rememberedBranches(folder).forEach((n) => used.add(n));
    for (const n of used) {
      if (!existing.includes(n)) {
        stale.set(n, [...(stale.get(n) ?? []), folder]);
      }
    }
  }
  if (!stale.size) {
    if (!picked) {
      void vscode.window.showInformationMessage(nothingToClean(branches));
    }
    return [];
  }
  let names = picked?.filter((n) => stale.has(n));
  if (!names) {
    const multiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
    const items = [...stale.keys()].sort().map((n) => ({
      label: n,
      description: multiRoot ? stale.get(n)!.map((f) => f.name).join(', ') : undefined,
      picked: true,
    }));
    const pick = await vscode.window.showQuickPick(items, {
      canPickMany: true,
      title: vscode.l10n.t('Remove records of branches that no longer exist'),
      placeHolder: vscode.l10n.t('Bookmarks that belong only to a removed branch will be shown on every branch'),
    });
    if (!pick?.length) {
      return [];
    }
    names = pick.map((p) => p.label);
  }
  const perFolder = new Map<vscode.WorkspaceFolder, Set<string>>();
  for (const n of names) {
    for (const folder of stale.get(n) ?? []) {
      let s = perFolder.get(folder);
      if (!s) {
        s = new Set<string>();
        perFolder.set(folder, s);
      }
      s.add(n);
    }
  }
  for (const [folder, folderNames] of perFolder) {
    await store.update(folder, (d) => ({
      ...d,
      bookmarks: (d.bookmarks ?? []).map((b) => {
        const hasPos = Object.keys(b.positions ?? {}).some((n) => folderNames.has(n));
        const home = b.homeBranch !== undefined && folderNames.has(b.homeBranch);
        if (!hasPos && !home) {
          return b;
        }
        const next = { ...b };
        if (hasPos) {
          next.positions = Object.fromEntries(Object.entries(b.positions!).filter(([n]) => !folderNames.has(n)));
          if (!Object.keys(next.positions).length) {
            delete next.positions;
          }
        }
        if (home) {
          delete next.scope;
          delete next.homeBranch;
        }
        return next;
      }),
    }));
    external.forgetBranches([...folderNames], folder);
  }
  return names;
}
