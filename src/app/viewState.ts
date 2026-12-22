import * as vscode from 'vscode';
import { BookmarkGrouping, FilterMode } from '../views/tree';
import { BookmarkStatusBar } from '../views/statusBar';
import { Services, setContext } from './services';

const STATE_FILTER = 'filterMode';
const STATE_GROUPING = 'bookmarkGrouping';
const STATE_HIDE_NOT_ON_BRANCH = 'hideNotOnBranch';
const STATE_BOOKMARK_SET = 'bookmarkSet';
const STATE_HIDDEN_SOURCES = 'hiddenSources';

type ViewServices = Pick<Services, 'store' | 'branches' | 'provider' | 'treeView' | 'gutter'>;

export class ViewState {
  private readonly defaultTitle: string | undefined;
  onViewChanged: () => void = () => undefined;

  constructor(
    private readonly s: ViewServices,
    private readonly statusBar: BookmarkStatusBar,
    private readonly state: vscode.Memento,
  ) {
    this.defaultTitle = s.treeView.title;
  }

  restore(): void {
    const { store, provider } = this.s;
    this.updateBranchLabel();
    store.setHiddenSources(this.state.get<string[]>(STATE_HIDDEN_SOURCES, []));
    store.onSourceFilterChanged = (hidden) => void this.state.update(STATE_HIDDEN_SOURCES, hidden);
    this.updateSources();
    store.setActiveSet(this.state.get<string>(STATE_BOOKMARK_SET) || undefined);
    store.onBookmarkSetChanged = (set) => {
      void this.state.update(STATE_BOOKMARK_SET, set);
      this.updateSet();
    };
    this.updateSet();
    provider.hideNotOnBranch = this.state.get<boolean>(STATE_HIDE_NOT_ON_BRANCH, false);
    void setContext('hideNotOnBranch', provider.hideNotOnBranch);
    provider.filterMode = this.state.get<string>(STATE_FILTER, 'all') === 'all' ? 'all' : 'bookmarks';
    provider.bookmarkGrouping = this.state.get<BookmarkGrouping>(STATE_GROUPING, 'file');
    void setContext('filterMode', provider.filterMode);
    void setContext('bookmarkGrouping', provider.bookmarkGrouping);
  }

  updateBranchLabel(): void {
    const { branches, store, treeView } = this.s;
    const ids = new Set<string>();
    let label: string | undefined;
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const b = branches.current(folder);
      if (b) {
        ids.add(b.id);
        label = b.name ?? vscode.l10n.t('detached {0}', b.id.slice(1, 8));
      }
    }
    const parts = [ids.size === 1 ? label : undefined, store.hiddenSourceList.length ? vscode.l10n.t('filtered') : undefined];
    const status = parts.filter(Boolean).join(' · ') || undefined;
    treeView.description = status;
    treeView.title = status ?? this.defaultTitle;
  }

  updateSources(): void {
    const { store } = this.s;
    void setContext('hasSources', store.sources().length > 0);
    void setContext('sourceFiltered', store.hiddenSourceList.length > 0);
    this.updateBranchLabel();
  }

  private updateSet(): void {
    void setContext('setActive', !!this.s.store.activeSet);
  }

  async setIconsHidden(hide: boolean): Promise<void> {
    this.s.gutter.hidden = hide;
    await setContext('iconsHidden', hide);
    this.statusBar.update();
  }

  async setHideNotOnBranch(hide: boolean): Promise<void> {
    const { provider } = this.s;
    if (provider.hideNotOnBranch === hide) {
      return;
    }
    provider.hideNotOnBranch = hide;
    await this.state.update(STATE_HIDE_NOT_ON_BRANCH, hide);
    await setContext('hideNotOnBranch', hide);
    provider.refreshBookmarks();
  }

  async show(filter: FilterMode, grouping: BookmarkGrouping = this.s.provider.bookmarkGrouping): Promise<void> {
    const { provider } = this.s;
    const filterChanged = provider.filterMode !== filter;
    const groupingChanged = provider.bookmarkGrouping !== grouping;
    provider.filterMode = filter;
    provider.bookmarkGrouping = grouping;
    this.onViewChanged();
    await this.state.update(STATE_FILTER, filter);
    await this.state.update(STATE_GROUPING, grouping);
    await setContext('filterMode', filter);
    await setContext('bookmarkGrouping', grouping);
    if (filterChanged) {
      provider.fire();
    } else if (groupingChanged) {
      provider.refreshBookmarks();
    }
  }

  groupBy(grouping: BookmarkGrouping): Promise<void> {
    return this.show(this.s.provider.filterMode, grouping);
  }
}
