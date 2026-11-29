import * as vscode from 'vscode';
import { MarkStore } from '../storage/store';
import { paletteColor } from './decor';
import { parseTags } from './model';
import { removeTypedWords, typedTags } from './tagInput';

/**
 * 書籤組：每個標籤就是一組書籤。選了一組時側邊欄、行號旁圖示、捲軸標記、上一個／下一個與快速搜尋只看這組，
 * 這時新增的書籤自動加上組名標籤。組名存在 MarkStore（`activeSet`），由 extension 記在 workspace state。
 */

/** 各標籤（書籤組）的書籤數，與不分組時的總數；只算畫面上可能看得到的（在目前分支上、來源沒被篩選掉）。 */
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

/** 標籤在選單裡的圓點圖示（有設定標籤顏色時用那個顏色）。 */
function tagIcon(store: MarkStore, tag: string): vscode.ThemeIcon {
  const color = paletteColor(store.tagColors().get(tag));
  return color ? new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor(color.theme)) : new vscode.ThemeIcon('tag');
}

/** 組名就是標籤，不能有空白或逗號（輸入標籤時以它們分隔）。 */
export function validSetName(input: string): string | undefined {
  const tags = parseTags(input);
  return tags.length === 1 ? tags[0] : undefined;
}

type SetPick = vscode.QuickPickItem & { set?: string; action?: 'all' | 'new' };

/** 側邊欄的「書籤組」按鈕：選一組、回到全部書籤，或新增一組（輸入組名）。 */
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

/** 新增書籤組：輸入組名後切換過去（這時還沒有書籤，之後新增的書籤會加上這個標籤）。 */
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

/** 已有的書籤被加進目前的書籤組時，在狀態列說一聲。 */
export function noticeJoinedSet(set: string): void {
  vscode.window.setStatusBarMessage(`$(layers) ${vscode.l10n.t('Added to bookmark set: {0}', set)}`, 3000);
}

type TagPick = vscode.QuickPickItem & { tag: string; isNew?: boolean };

/**
 * 編輯標籤（行號書籤、函式書籤共用）：勾選已有的標籤，可以多選；輸入新名字會在清單最後出現「新標籤」項目，勾選即加入。
 * 打新名字後直接按 Enter：游標停在「新標籤」項目上（沒有其他符合的標籤）時加入；停在既有標籤上時只算勾選的。
 * 回傳新的標籤清單；取消時回傳 undefined。
 */
export function pickTags(store: MarkStore, current: string[], title: string): Promise<string[] | undefined> {
  return new Promise((resolve) => {
    const qp = vscode.window.createQuickPick<TagPick>();
    qp.title = title;
    qp.canSelectMany = true;
    qp.placeholder = vscode.l10n.t('Check the tags to use. Type a name to add a new tag.');
    // 標籤顯示成 #名稱，輸入 #auth 或 auth 都篩得到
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
      // sel 已包含被輸入的字篩掉、但仍勾選的既有標籤
      checked = new Set(sel.filter((i) => !i.isNew).map((i) => i.tag));
      if (added.length) {
        // 勾選「新標籤」：變成一般的標籤項目（已勾選），輸入框只拿掉這幾個字
        addNew(added);
        qp.value = removeTypedWords(qp.value, added);
        render();
      }
    });
    let done = false;
    qp.onDidAccept(() => {
      done = true;
      if (qp.activeItems[0]?.isNew) {
        // 打的字一起算：新的新增，和既有標籤同名的直接勾選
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
