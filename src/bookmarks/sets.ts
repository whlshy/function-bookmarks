import * as vscode from 'vscode';
import { MarkStore } from '../storage/store';
import { paletteColor } from './decor';
import { parseTags } from './model';
import { removeTypedWords, typedTags } from './tagInput';

export function setCounts(store: MarkStore): { total: number; byTag: Map<string, number> } {
  const byTag = new Map<string, number>();
  let total = 0;
  const count = (tags: string[] | undefined) => {
    total++;
    for (const t of tags ?? []) {
      byTag.set(t, (byTag.get(t) ?? 0) + 1);
    }
  };
  for (const e of store.allBookmarks()) {
    if (store.isPresent(e.folder, e.bookmark) && store.shownBySource(e.bookmark)) {
      count(e.bookmark.tags);
    }
  }
  if (store.favoritesShown) {
    for (const f of store.allFavorites()) {
      count(f.mark.tags);
    }
  }
  return { total, byTag };
}

function tagIcon(store: MarkStore, tag: string): vscode.ThemeIcon {
  const color = paletteColor(store.tagColors().get(tag));
  return color ? new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor(color.theme)) : new vscode.ThemeIcon('tag');
}

export function validSetName(input: string): string | undefined {
  const tags = parseTags(input);
  return tags.length === 1 ? tags[0] : undefined;
}

type SetPick = vscode.QuickPickItem & { set?: string; action?: 'all' | 'new' };

export async function chooseBookmarkSet(store: MarkStore): Promise<void> {
  const { total, byTag } = setCounts(store);
  const current = store.activeSet;
  const tags = [...new Set([...store.allTags(), ...(current ? [current] : [])])].sort((a, b) => a.localeCompare(b));
  const mark = (on: boolean) => (on ? ` · ${vscode.l10n.t('current')}` : '');
  const items: SetPick[] = [
    {
      label: `$(list-flat) ${vscode.l10n.t('All bookmarks')}`,
      description: `${total}${mark(!current)}`,
      action: 'all',
    },
    { label: vscode.l10n.t('Bookmark sets'), kind: vscode.QuickPickItemKind.Separator },
    ...tags.map((t) => ({ label: t, iconPath: tagIcon(store, t), description: `${byTag.get(t) ?? 0}${mark(t === current)}`, set: t })),
    { label: '', kind: vscode.QuickPickItemKind.Separator },
    { label: `$(add) ${vscode.l10n.t('New bookmark set…')}`, action: 'new' },
  ];
  const pick = await vscode.window.showQuickPick(items, {
    title: vscode.l10n.t('Switch bookmark set'),
    placeHolder: tags.length
      ? vscode.l10n.t('Show only bookmarks with this tag. Bookmarks you add go into the set.')
      : vscode.l10n.t('No tags yet. Create a set, then the bookmarks you add go into it.'),
  });
  if (!pick) {
    return;
  }
  if (pick.action === 'all') {
    store.setActiveSet(undefined);
  } else if (pick.action === 'new') {
    await newBookmarkSet(store);
  } else if (pick.set) {
    store.setActiveSet(pick.set);
  }
}

export async function newBookmarkSet(store: MarkStore, value?: string): Promise<void> {
  const input =
    value ??
    (await vscode.window.showInputBox({
      title: vscode.l10n.t('New bookmark set'),
      prompt: vscode.l10n.t('The set name is a tag. Bookmarks you add while the set is shown get this tag.'),
      validateInput: (v) => (v.trim() && !validSetName(v) ? vscode.l10n.t('Use one word without spaces or commas.') : undefined),
    }));
  const name = input === undefined ? undefined : validSetName(input);
  if (name) {
    store.setActiveSet(name);
  }
}

export function noticeJoinedSet(set: string): void {
  vscode.window.setStatusBarMessage(`$(layers) ${vscode.l10n.t('Added to bookmark set: {0}', set)}`, 3000);
}

type TagPick = vscode.QuickPickItem & { tag: string; isNew?: boolean };

export function pickTags(store: MarkStore, current: string[], title: string): Promise<string[] | undefined> {
  return new Promise((resolve) => {
    const qp = vscode.window.createQuickPick<TagPick>();
    qp.title = title;
    qp.canSelectMany = true;
    qp.placeholder = vscode.l10n.t('Check the tags to use. Type a name to add a new tag.');
    const itemOf = (tag: string): TagPick => ({ label: `#${tag}`, iconPath: tagIcon(store, tag), tag });
    let known = [...new Set([...store.allTags(), ...current])].sort((a, b) => a.localeCompare(b));
    let checked = new Set(current);
    let rendering = false;
    const render = () => {
      rendering = true;
      const fresh: TagPick[] = typedTags(qp.value, known).fresh.map((t) => ({
        label: `$(add) #${t}`,
        description: vscode.l10n.t('New tag'),
        tag: t,
        isNew: true,
        alwaysShow: true,
      }));
      qp.items = [...known.map(itemOf), ...fresh];
      qp.selectedItems = qp.items.filter((i) => !i.isNew && checked.has(i.tag));
      rendering = false;
    };
    const addNew = (tags: string[]) => {
      known = [...new Set([...known, ...tags])].sort((a, b) => a.localeCompare(b));
      tags.forEach((t) => checked.add(t));
    };
    qp.onDidChangeValue(() => render());
    qp.onDidChangeSelection((sel) => {
      if (rendering) {
        return;
      }
      const added = sel.filter((i) => i.isNew).map((i) => i.tag);
      checked = new Set(sel.filter((i) => !i.isNew).map((i) => i.tag));
      if (added.length) {
        addNew(added);
        qp.value = removeTypedWords(qp.value, added);
        render();
      }
    });
    let done = false;
    qp.onDidAccept(() => {
      done = true;
      if (qp.activeItems[0]?.isNew) {
        const typed = typedTags(qp.value, known);
        addNew(typed.fresh);
        typed.existing.forEach((t) => checked.add(t));
      }
      const order = [...current.filter((t) => checked.has(t)), ...[...checked].filter((t) => !current.includes(t))];
      resolve(order);
      qp.hide();
    });
    qp.onDidHide(() => {
      if (!done) {
        resolve(undefined);
      }
      qp.dispose();
    });
    render();
    qp.show();
  });
}
