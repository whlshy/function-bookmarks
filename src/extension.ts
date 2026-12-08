import * as vscode from 'vscode';
import { BookmarkCommands, isBookmarkLinkArg, revealLine } from './bookmarks/commands';
import { BookmarkTracker } from './bookmarks/tracker';
import { BookmarkExtras } from './bookmarks/extras';
import { registerExtrasCommands } from './bookmarks/extrasCommands';
import { BookmarkRemovalUndo } from './bookmarks/removalUndo';
import { chooseBookmarkSet, newBookmarkSet, validSetName } from './bookmarks/sets';
import { BookmarkStatusBar } from './views/statusBar';
import { RuleTester } from './views/ruleTester';
import { ExternalChangeWatcher } from './bookmarks/externalWatcher';
import { watchGitHead } from './bookmarks/gitHead';
import { BranchService } from './git/branchService';
import { cleanBranchRecords, setBranchScope } from './git/branchCommands';
import { registerShareCommands } from './share/shareCommands';
import { ReconcileWatcher } from './storage/reconcileWatcher';
import { Commands, reveal } from './commands';
import { readSettings, SECTION } from './config';
import { TemplateResolver } from './django/resolver';
import { RuleError, SymbolKindName } from './detection/types';
import { MarkStore, BookmarkEntry } from './storage/store';
import { FavoritesModel } from './symbols/favorites';
import { ProjectFiles } from './symbols/projectFiles';
import { SymbolService } from './symbols/symbolService';
import { mermaidPlugin } from './markdown/mermaid';
import { BookmarkHoverProvider, HOVER_ACTION, HoverActionArg } from './views/hover';
import { findByPath, findInnermost } from './detection/engine';
import { FavoriteGutter } from './views/gutter';
import { FileEvents } from './util/fileEvents';
import { NoteEditor, PREVIEW_NOTE_COMMAND } from './views/noteEditor';
import { collectProjectSymbols, searchFunctions, searchMarks } from './views/search';
import { BookmarkGrouping, BookmarkNode, COMMANDS, FavoriteNode, FilterMode, FunctionTreeProvider, SymbolNode, TreeNode } from './views/tree';
import { sameUri } from './util/uris';
import { chooseCursorBookmarkTarget, chooseFollowSection } from './util/followCursor';
import { BookmarkSearchBox } from './views/searchBox';
import { StartupLog, StartupTiming } from './util/startupLog';
import { plainOptions, stringArg, stringArrayArg } from './util/commandArgs';
import { SkillSetup, SkillTargetId } from './ai/skillSetup';
import { fileGroupKey, isBookmarkNode, lineArg } from './util/editorArgs';
import { stripBom } from './util/bom';
import { isManifestLocalizationMissing, NlsBundle, nlsLocaleCandidates } from './util/manifestLocale';

const VIEW_ID = 'functionBookmarks.tree';
const STATE_FILTER = 'filterMode';
const STATE_BM_GROUP = 'bookmarkGrouping';
const STATE_HIDE_AWAY = 'hideNotOnBranch';
const STATE_BOOKMARK_SET = 'bookmarkSet';
const STATE_HIDDEN_SOURCES = 'hiddenSources';

export interface ExtensionApi {
  /** 給整合測試使用。 */
  provider: FunctionTreeProvider;
  store: MarkStore;
  favorites: FavoritesModel;
  commands: Commands;
  bookmarks: BookmarkCommands;
  removalUndo: BookmarkRemovalUndo;
  tracker: BookmarkTracker;
  external: ExternalChangeWatcher;
  branches: BranchService;
  reconciler: ReconcileWatcher;
  gutter: FavoriteGutter;
  extras: BookmarkExtras;
  statusBar: BookmarkStatusBar;
  ruleTester: RuleTester;
  notes: NoteEditor;
  searchBox: BookmarkSearchBox;
  skillSetup: SkillSetup;
  /** 啟動 5 秒後背景更新已安裝 AI Skill 的完成通知（供整合測試避免與背景更新競態）。 */
  skillRefreshReady: Promise<void>;
  refreshNow(): Promise<void>;
  /** 立即執行一次游標跟隨，回傳被標示的節點。 */
  followCursor(): SymbolNode | BookmarkNode | FavoriteNode | undefined;
  /** 立即重算游標所在位置是否有書籤（供編輯器右鍵選單 when 條件與整合測試用）。 */
  updateCursorBookmarkContext(): Promise<boolean>;
  treeView: vscode.TreeView<TreeNode>;
  collectProjectSymbols(): ReturnType<typeof collectProjectSymbols>;
  /** 內建 Markdown 預覽會呼叫：加上 Mermaid 繪圖。 */
  extendMarkdownIt(md: unknown): unknown;
  /** 啟動各階段計時紀錄（毫秒）。 */
  startupTimings: StartupTiming[];
  /** 用同一個 workspaceState 重新建立樹狀檢視提供者（給整合測試模擬重開用，呼叫端負責 dispose）。 */
  recreateProvider(): FunctionTreeProvider;
  /** 用同一個 ExtensionContext 重新建立 MarkStore（給整合測試模擬重開用，呼叫端負責 dispose）。 */
  recreateStore(): MarkStore;
}

/** 停用時等待尚未寫完的書籤與外部監看快照寫入完成。 */
let activeDeactivate: (() => Promise<void>) | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<ExtensionApi> {
  const startup = new StartupLog();
  context.subscriptions.push(startup);
  const service = new SymbolService();
  const store = new MarkStore(context);
  const branches = new BranchService();
  store.branchOf = (folder) => branches.name(folder);
  // 平行讀取書籤檔與 git 分支，互不等待
  await Promise.all([
    startup.measure('store.init', () => store.init()),
    startup.measure('branches.refresh', () => branches.refresh()),
  ]);
  const setupStart = performance.now();
  const files = new FileEvents();
  const favorites = new FavoritesModel(store, service, files);
  const project = new ProjectFiles(files);
  const resolver = new TemplateResolver(service);
  const notes = new NoteEditor(context.globalStorageUri);
  const provider = new FunctionTreeProvider(service, store, favorites, project, resolver, context.workspaceState, (uri) =>
    notes.isNoteDocument(uri),
  );
  const removalUndo = new BookmarkRemovalUndo(store, service);
  const commands = new Commands(service, store, resolver, notes, removalUndo);
  const bookmarks = new BookmarkCommands(store, service, notes, favorites, () => provider.searchMatcher(), removalUndo);
  const tracker = new BookmarkTracker(store, service);
  const external = new ExternalChangeWatcher(store, service, context.workspaceState, branches, files);
  tracker.handledByDiff = (e, changes) => external.handlesByDiff(e, changes);
  tracker.beforeRefreshAnchors = (doc) => external.flushEditorChanges(doc);
  const reconciler = new ReconcileWatcher(store, service);
  const gutter = new FavoriteGutter(context.extensionUri, service, store);
  const hover = new BookmarkHoverProvider(service, store);
  const extras = new BookmarkExtras(
    store,
    service,
    favorites,
    bookmarks,
    (fav, options) => commands.openFavorite(fav, options),
    () => gutter.update(),
  );
  const statusBar = new BookmarkStatusBar(store, favorites, gutter);
  const ruleTester = new RuleTester(service);
  const setIconsHidden = async (hide: boolean) => {
    gutter.hidden = hide;
    await vscode.commands.executeCommand('setContext', 'functionBookmarks.iconsHidden', hide);
    statusBar.update();
  };
  const treeView = vscode.window.createTreeView<TreeNode>(VIEW_ID, {
    treeDataProvider: provider,
    showCollapseAll: true,
  });
  const reportedErrors = new Set<string>();

  // 書籤搜尋：清單第一列顯示搜尋字串，輸入框開在畫面上方，打字即時篩選「書籤」區
  const openMatch = async (node: TreeNode | undefined) => {
    if (node?.type === 'bookmark') {
      await bookmarks.openBookmark(node);
    } else if (node?.type === 'favorite') {
      await commands.openFavorite(node.fav);
    }
  };
  const setSearchContext = () => void vscode.commands.executeCommand('setContext', 'functionBookmarks.searching', provider.searching);
  const searchBox = new BookmarkSearchBox(context.workspaceState, {
    onQuery: (q) => {
      const was = provider.searching;
      if (!provider.setQuery(q)) {
        return;
      }
      setSearchContext();
      // 開始搜尋時展開「書籤」區（使用者先前收合了也看得到結果）
      if (!was && provider.searching) {
        void treeView.reveal(provider.sections.bookmarks, { expand: true, select: false, focus: false }).then(undefined, () => undefined);
      }
    },
    onEnter: () => openMatch(provider.firstMatch()),
    onDown: async () => {
      const node = provider.firstMatch();
      if (node) {
        await treeView.reveal(node, { select: true, focus: true }).then(undefined, () => undefined);
      } else {
        await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
      }
    },
  });
  provider.setQuery(searchBox.query);
  setSearchContext();

  // 側邊欄標題旁顯示目前分支（多個資料夾在不同分支時不顯示）
  // 單一檢視合併到容器標題列時 VS Code 只會顯示 title（不顯示 description），所以同時設 title 讓分支名在預設寬度看得到
  const defaultViewTitle = treeView.title;
  const updateBranchLabel = () => {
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
    treeView.title = status ?? defaultViewTitle;
  };
  updateBranchLabel();

  // 來源篩選：記住被隱藏的來源；有匯入的書籤時才顯示篩選按鈕
  store.setHiddenSources(context.workspaceState.get<string[]>(STATE_HIDDEN_SOURCES, []));
  store.onSourceFilterChanged = (hidden) => void context.workspaceState.update(STATE_HIDDEN_SOURCES, hidden);
  const updateSourceContext = () => {
    void vscode.commands.executeCommand('setContext', 'functionBookmarks.hasSources', store.sources().length > 0);
    void vscode.commands.executeCommand('setContext', 'functionBookmarks.sourceFiltered', store.hiddenSourceList.length > 0);
    updateBranchLabel();
  };
  updateSourceContext();

  // 書籤組：記住目前選的組（每個工作區各自記），並讓標題列按鈕換成「選了組」的樣子
  const updateSetContext = () =>
    void vscode.commands.executeCommand('setContext', 'functionBookmarks.setActive', !!store.activeSet);
  store.setActiveSet(context.workspaceState.get<string>(STATE_BOOKMARK_SET) || undefined);
  store.onBookmarkSetChanged = (set) => {
    void context.workspaceState.update(STATE_BOOKMARK_SET, set);
    updateSetContext();
  };
  updateSetContext();
  const setHideAway = async (hide: boolean) => {
    if (provider.hideNotOnBranch === hide) {
      return;
    }
    provider.hideNotOnBranch = hide;
    await context.workspaceState.update(STATE_HIDE_AWAY, hide);
    await vscode.commands.executeCommand('setContext', 'functionBookmarks.hideNotOnBranch', hide);
    provider.refreshBookmarks();
  };
  const initialHideAway = context.workspaceState.get<boolean>(STATE_HIDE_AWAY, false);
  provider.hideNotOnBranch = initialHideAway;
  void vscode.commands.executeCommand('setContext', 'functionBookmarks.hideNotOnBranch', initialHideAway);

  const applyViewState = async (filter: FilterMode, bmGroup: BookmarkGrouping = provider.bookmarkGrouping) => {
    const filterChanged = provider.filterMode !== filter;
    const groupChanged = provider.bookmarkGrouping !== bmGroup;
    provider.filterMode = filter;
    provider.bookmarkGrouping = bmGroup;
    lastRevealed = undefined;
    await context.workspaceState.update(STATE_FILTER, filter);
    await context.workspaceState.update(STATE_BM_GROUP, bmGroup);
    await vscode.commands.executeCommand('setContext', 'functionBookmarks.filterMode', filter);
    await vscode.commands.executeCommand('setContext', 'functionBookmarks.bookmarkGrouping', bmGroup);
    if (filterChanged) {
      provider.fire();
    } else if (groupChanged) {
      provider.refreshBookmarks();
    }
  };
  // 0.1.x 以前的「只顯示收藏」併入「只顯示書籤」；啟動時只讀不回寫 workspaceState，也不串行等待 setContext
  const savedFilter = context.workspaceState.get<string>(STATE_FILTER, 'all');
  const initialFilter: FilterMode = savedFilter === 'all' ? 'all' : 'bookmarks';
  const initialGroup = context.workspaceState.get<BookmarkGrouping>(STATE_BM_GROUP, 'file');
  provider.filterMode = initialFilter;
  provider.bookmarkGrouping = initialGroup;
  void vscode.commands.executeCommand('setContext', 'functionBookmarks.filterMode', initialFilter);
  void vscode.commands.executeCommand('setContext', 'functionBookmarks.bookmarkGrouping', initialGroup);


  const reportErrors = (errors: RuleError[]) => {
    for (const e of errors) {
      const key = `${e.ruleId}:${e.message}`;
      if (reportedErrors.has(key)) {
        continue;
      }
      reportedErrors.add(key);
      const open = vscode.l10n.t('Open Settings');
      void vscode.window
        .showWarningMessage(vscode.l10n.t('Detection rule "{0}" is invalid: {1}', e.ruleId, e.message), open)
        .then((pick) => {
          if (pick === open) {
            void vscode.commands.executeCommand('workbench.action.openSettings', `${SECTION}.detection.rules`);
          }
        });
    }
  };

  const refreshNow = async () => {
    const hasContent = await provider.refresh(vscode.window.activeTextEditor);
    if (provider.currentFile) {
      reportErrors(provider.currentFile.errors);
    }
    void updateCursorBookmarkContext();
    if (hasContent || chooseFollowSection(provider.filterMode, provider.isExpanded(provider.sections.currentFile)) === 'bookmarks') {
      followCursor();
    }
  };

  let refreshTimer: NodeJS.Timeout | undefined;
  const scheduleRefresh = (delay = 300) => {
    if (refreshTimer) {
      clearTimeout(refreshTimer);
    }
    refreshTimer = setTimeout(() => void refreshNow(), delay);
  };

  /** 側邊欄目前選取的項目是否就是指向這個函式（例如剛點的收藏），是的話不搶走選取。 */
  // 記住最後選取的項目：側邊欄重新整理的瞬間 selection 可能暫時是空的
  let lastSelected: TreeNode | undefined;
  const selectionPointsTo = (uri: vscode.Uri, path: string, line: number): boolean => {
    const sel = treeView.selection[0] ?? lastSelected;
    if (sel?.type === 'bookmark') {
      // 剛點了書籤：游標還停在書籤那一行就不搶走選取
      return sameUri(sel.entry.uri, uri) && sel.entry.bookmark.line === line;
    }
    if (sel?.type === 'favorite') {
      return sameUri(sel.fav.uri, uri) && sel.fav.mark.path === path;
    }
    if (sel?.type === 'symbol') {
      return sameUri(sel.uri, uri) && sel.symbol.path === path;
    }
    return false;
  };

  /** 「書籤」區游標跟隨時，側邊欄目前選取是否已指向同一筆書籤（含多標籤分組的另一處）。 */
  const bookmarkSelectionPointsTo = (node: BookmarkNode | FavoriteNode): boolean => {
    const sel = treeView.selection[0] ?? lastSelected;
    if (node.type === 'bookmark') {
      return (
        sel?.type === 'bookmark' &&
        sameUri(sel.entry.uri, node.entry.uri) &&
        (sel.entry.bookmark.id === node.entry.bookmark.id || sel.entry.bookmark.line === node.entry.bookmark.line)
      );
    }
    return (
      sel?.type === 'favorite' &&
      sameUri(sel.fav.uri, node.fav.uri) &&
      sel.fav.mark.path === node.fav.mark.path &&
      sel.fav.mark.kind === node.fav.mark.kind
    );
  };

  /** 上層有被使用者收合的節點（例如收合了「目前檔案」）時，不為了跟隨游標把它展開。 */
  const hasCollapsedAncestor = (node: TreeNode): boolean => {
    for (let p = provider.getParent(node); p; p = provider.getParent(p)) {
      if (provider.isExpanded(p) === false) {
        return true;
      }
    }
    return false;
  };

  /** 編輯器游標所在位置的書籤：游標這一行有看得到的行號書籤優先，其次為游標所在的函式書籤。 */
  const resolveCursorBookmark = async (): Promise<
    { kind: 'line'; entry: BookmarkEntry } | { kind: 'symbol'; node: SymbolNode } | undefined
  > => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || notes.isNoteDocument(editor.document.uri)) {
      return undefined;
    }
    const lineEntry = bookmarks.entryOf(undefined);
    if (lineEntry) {
      return { kind: 'line', entry: lineEntry };
    }
    if (!store.favoritesShown || !store.locate(editor.document.uri)) {
      return undefined;
    }
    const file = await service.getSymbols(editor.document);
    const sym = findInnermost(file.symbols, editor.selection.active.line);
    if (!sym || sym.kind === 'reference' || !store.favoriteShown(store.get(editor.document.uri, sym))) {
      return undefined;
    }
    const node: SymbolNode = {
      type: 'symbol',
      scope: 'current',
      uri: editor.document.uri,
      symbol: sym,
      parent: provider.sections.currentFile,
      children: [],
      id: '',
    };
    return { kind: 'symbol', node };
  };

  let cursorHasBookmarkState: boolean | undefined;
  let cursorCtxSeq = 0;
  const updateCursorBookmarkContext = async (): Promise<boolean> => {
    const seq = ++cursorCtxSeq;
    let has = false;
    const editor = vscode.window.activeTextEditor;
    if (editor && !notes.isNoteDocument(editor.document.uri) && store.locate(editor.document.uri)) {
      if (bookmarks.entryOf(undefined)) {
        has = true;
      } else if (store.favoritesShown) {
        const uriStr = editor.document.uri.toString();
        if (store.allFavorites().some((f) => f.uri.toString() === uriStr)) {
          const file = await service.getSymbols(editor.document);
          if (seq !== cursorCtxSeq) {
            return cursorHasBookmarkState ?? false;
          }
          const sym = findInnermost(file.symbols, editor.selection.active.line);
          has = !!(sym && sym.kind !== 'reference' && store.favoriteShown(store.get(editor.document.uri, sym)));
        }
      }
    }
    if (seq !== cursorCtxSeq) {
      return cursorHasBookmarkState ?? false;
    }
    if (has !== cursorHasBookmarkState) {
      cursorHasBookmarkState = has;
      await vscode.commands.executeCommand('setContext', 'functionBookmarks.cursorHasBookmark', has);
    }
    return has;
  };
  void updateCursorBookmarkContext();

  const isTreeNodeArg = (arg: unknown): arg is TreeNode =>
    !!arg && typeof arg === 'object' && !(arg instanceof vscode.Uri) && typeof (arg as { type?: unknown }).type === 'string';

  const isRenameableSymbol = (node: TreeNode): node is SymbolNode => {
    if (node.type !== 'symbol' || node.symbol.kind === 'reference') {
      return false;
    }
    const mark = store.get(node.uri, node.symbol);
    return !!((mark?.favorite && store.inActiveSet(mark)) || mark?.alias);
  };

  const noBookmarkAtCursor = () => {
    void vscode.window.showInformationMessage(vscode.l10n.t('There is no bookmark at the cursor.'));
  };

  let lastRevealed: string | undefined;
  /** 在側邊欄標示游標所在的函式或書籤；回傳實際標示的節點（測試用）。 */
  const followCursor = (): SymbolNode | BookmarkNode | FavoriteNode | undefined => {
    const editor = vscode.window.activeTextEditor;
    if (
      !editor ||
      notes.isNoteDocument(editor.document.uri) ||
      !treeView.visible ||
      !readSettings(editor.document.uri).followCursor
    ) {
      return undefined;
    }
    const section = chooseFollowSection(provider.filterMode, provider.isExpanded(provider.sections.currentFile));
    if (section === 'currentFile') {
      if (!provider.currentFile || !sameUri(editor.document.uri, provider.currentFile.uri)) {
        return undefined;
      }
      const node = provider.nodeAt(editor.selection.active.line);
      if (!node || node.id === lastRevealed) {
        return undefined;
      }
      if (selectionPointsTo(editor.document.uri, node.symbol.path, editor.selection.active.line) || hasCollapsedAncestor(node)) {
        return undefined;
      }
      lastRevealed = node.id;
      void treeView.reveal(node, { select: true, focus: false, expand: false }).then(undefined, () => undefined);
      return node;
    }
    // 「目前檔案」被使用者收合或只顯示書籤：改在「書籤」區標示游標所在的書籤
    if (provider.isExpanded(provider.sections.bookmarks) === false) {
      return undefined;
    }
    const line = editor.selection.active.line;
    const lineEntry = bookmarks.entryOf(undefined);
    const symbols = provider.currentFile && sameUri(editor.document.uri, provider.currentFile.uri) ? provider.currentFile.symbols : [];
    const target = chooseCursorBookmarkTarget({
      lineBookmarkId: lineEntry?.bookmark.id,
      symbols,
      line,
      favoritesShown: store.favoritesShown,
      isFavorite: (sym) => store.favoriteShown(store.get(editor.document.uri, sym)),
    });
    if (!target) {
      return undefined;
    }
    const node = provider.bookmarkNodeFor(
      editor.document.uri,
      target.kind === 'line' ? target : { kind: 'symbol', path: target.symbol.path, kindName: target.symbol.kind },
    );
    if (!node) {
      return undefined;
    }
    const id = provider.nodeId(node);
    if (!id || id === lastRevealed) {
      return undefined;
    }
    if (bookmarkSelectionPointsTo(node) || hasCollapsedAncestor(node)) {
      return undefined;
    }
    lastRevealed = id;
    void treeView.reveal(node, { select: true, focus: false, expand: false }).then(undefined, () => undefined);
    return node;
  };

  let cursorTimer: NodeJS.Timeout | undefined;
  const reg = (id: string, fn: (...args: any[]) => unknown) => vscode.commands.registerCommand(id, fn);

  // 已設定過的 AI Agent Skill 跟著套件版本更新（背景進行，不拖慢啟動）
  const skillSetup = new SkillSetup(context);
  let skillRefreshTimer: NodeJS.Timeout | undefined;
  let resolveSkillRefresh!: () => void;
  const skillRefreshReady = new Promise<void>((resolve) => {
    resolveSkillRefresh = resolve;
    skillRefreshTimer = setTimeout(() => {
      skillRefreshTimer = undefined;
      void skillSetup.refreshInstalled().catch(() => undefined).finally(resolve);
    }, 5000);
  });
  context.subscriptions.push({
    dispose: () => {
      if (skillRefreshTimer) {
        clearTimeout(skillRefreshTimer);
        skillRefreshTimer = undefined;
        resolveSkillRefresh();
      }
    },
  });
  context.subscriptions.push(
    files,
    store,
    favorites,
    project,
    resolver,
    provider,
    gutter,
    statusBar,
    ruleTester,
    vscode.languages.registerHoverProvider({ scheme: 'file' }, hover),
    notes,
    tracker,
    external,
    branches,
    watchGitHead(() => void branches.refresh().then(() => external.checkAll())),
    reconciler,
    treeView,
    searchBox,
    reg('functionBookmarks.focusSearch', async () => {
      // 先打開側邊欄，打字時才看得到下方的書籤即時篩選
      if (!treeView.visible) {
        await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
      }
      searchBox.open();
    }),
    reg('functionBookmarks.clearSearch', () => searchBox.setQuery('')),
    reg('functionBookmarks.searchToList', () => searchBox.toList()),
    reg('functionBookmarks.searchClearAndClose', () => searchBox.clearAndClose()),
    reg('functionBookmarks.refresh', async () => {
      await store.recheckBroken();
      service.invalidate();
      reportedErrors.clear();
      void favorites.refresh();
      provider.fire();
      return refreshNow();
    }),
    reg(COMMANDS.reveal, (uri: vscode.Uri, line: number, startCol: number, endCol: number) => reveal(uri, line, startCol, endCol)),
    reg(COMMANDS.openFavorite, (fav) => commands.openFavorite(fav)),
    reg(COMMANDS.openTemplate, (node?: TreeNode) => commands.openTemplate(node)),
    reg('functionBookmarks.addFavorite', (node?: TreeNode) => commands.setFavorite(node, true)),
    reg('functionBookmarks.removeFavorite', (node?: TreeNode) => commands.setFavorite(node, false)),
    reg('functionBookmarks.toggleFavorite', (node?: TreeNode) => commands.setFavorite(node, 'toggle')),
    reg('functionBookmarks.renameDisplayName', (node?: TreeNode, value?: unknown) => {
      // 側邊欄 F2 或函式右鍵呼叫：只針對可改名的書籤／函式節點動作，在非書籤節點（分組、檔案、區段等）不退回改編輯器游標處函式
      const n = node ?? treeView.selection[0];
      if (!n) {
        return undefined;
      }
      const v = stringArg(value);
      if (isBookmarkNode(n)) {
        return bookmarks.rename(n, v);
      }
      if (n.type === 'favorite' || isRenameableSymbol(n)) {
        return commands.rename(n, v);
      }
      return undefined;
    }),
    reg('functionBookmarks.editNote', async (node?: unknown) => {
      // 行號右鍵選單（{ lineNumber, uri }）：針對右鍵那一行（而非游標所在行）編輯備註；沒書籤就先依 Alt+Shift+B B 規則建立
      const at = lineArg(node);
      if (at) {
        const hit = await bookmarks.ensureAtLine(at);
        if (!hit) {
          return undefined;
        }
        if (hit.kind === 'line') {
          return bookmarks.editNote({ type: 'bookmark', entry: hit.entry });
        }
        const symNode: SymbolNode = { type: 'symbol', scope: 'current', uri: hit.uri, symbol: hit.symbol, parent: provider.sections.currentFile, children: [], id: '' };
        return commands.editNote(symNode);
      }
      // 從編輯器右鍵呼叫（參數是檔案 Uri）：游標所在行有書籤就編輯書籤的備註，否則編輯函式的備註
      if (node instanceof vscode.Uri) {
        return bookmarks.entryOf(undefined) ? bookmarks.editNote() : commands.editNote(undefined);
      }
      if (node !== undefined) {
        return isBookmarkNode(node) ? bookmarks.editNote(node) : commands.editNote(node as TreeNode);
      }
      // 命令選擇區／無參數呼叫：游標所在行有看得到的行號書籤時優先編輯它的備註，否則改看側邊欄選取或游標所在函式
      if (bookmarks.entryOf(undefined)) {
        return bookmarks.editNote();
      }
      const n = treeView.visible ? treeView.selection[0] : undefined;
      return isBookmarkNode(n) ? bookmarks.editNote(n) : commands.editNote(n);
    }),
    reg(PREVIEW_NOTE_COMMAND, (arg?: unknown) => {
      if (arg instanceof vscode.Uri) {
        return bookmarks.entryOf(undefined) ? bookmarks.previewNote() : commands.previewNote(undefined);
      }
      if (arg !== undefined) {
        return isBookmarkNode(arg) || isBookmarkLinkArg(arg) ? bookmarks.previewNote(arg) : commands.previewNote(arg as TreeNode);
      }
      if (bookmarks.entryOf(undefined)) {
        return bookmarks.previewNote();
      }
      const n = treeView.visible ? treeView.selection[0] : undefined;
      return isBookmarkNode(n) || isBookmarkLinkArg(n) ? bookmarks.previewNote(n) : commands.previewNote(n as TreeNode);
    }),
    // 函式名稱提示中的連結：加入／移除書籤、重新命名、編輯備註
    reg(HOVER_ACTION, async (arg: HoverActionArg) => {
      const uri = vscode.Uri.parse(arg.uri);
      if (arg.action === 'toggle') {
        const result = await commands.toggleFavoriteAt(uri, arg.path, arg.kind as SymbolKindName, arg.line);
        // 開著的提示內容無法更新（還寫著「加入書籤」）：關掉它，滑鼠再移上去就是新的內容
        await vscode.commands.executeCommand('editor.action.hideHover').then(undefined, () => undefined);
        if (result !== 'added') {
          // 加進書籤組已有狀態列提示；移除時由復原通知取代狀態列訊息
          return undefined;
        }
        const name = arg.path.split('.').pop() ?? arg.path;
        vscode.window.setStatusBarMessage(`$(star-full) ${vscode.l10n.t('Bookmark added: {0}', name)}`, 3000);
        return undefined;
      }
      const file = await service.getForUri(uri);
      const symbol = file && findByPath(file.symbols, arg.path, arg.kind);
      if (!symbol) {
        return undefined;
      }
      const node: SymbolNode = { type: 'symbol', scope: 'current', uri, symbol, parent: provider.sections.currentFile, children: [], id: '' };
      if (arg.action === 'tags') {
        // 和加入書籤一樣：開著的提示不會更新，先關掉再開標籤選單
        await vscode.commands.executeCommand('editor.action.hideHover').then(undefined, () => undefined);
        return commands.editTags(node);
      }
      return arg.action === 'rename' ? commands.rename(node) : commands.editNote(node);
    }),
    reg(COMMANDS.revealLine, (uri: vscode.Uri, line: number) => revealLine(uri, line)),
    reg(COMMANDS.openBookmark, (arg?: unknown) => bookmarks.openBookmark(arg)),
    // 也可從行號右鍵選單呼叫（參數為 { lineNumber, uri }）
    reg('functionBookmarks.toggleBookmark', (arg?: unknown) => bookmarks.toggle(lineArg(arg))),
    reg('functionBookmarks.addLabeledBookmark', (arg?: unknown) => bookmarks.addLabeled(undefined, lineArg(arg))),
    // 函式書籤與行號書籤共用同一組指令：從側邊欄呼叫時作用在該節點；從命令選擇區／編輯器右鍵／快捷鍵呼叫時作用在游標所在的書籤
    reg('functionBookmarks.renameBookmark', async (arg?: unknown, value?: unknown) => {
      const v = stringArg(value);
      if (isTreeNodeArg(arg)) {
        if (isBookmarkNode(arg)) {
          return bookmarks.rename(arg, v);
        }
        if (arg.type === 'favorite' || isRenameableSymbol(arg)) {
          return commands.rename(arg, v);
        }
        return undefined;
      }
      const hit = await resolveCursorBookmark();
      if (!hit) {
        noBookmarkAtCursor();
        return undefined;
      }
      return hit.kind === 'line'
        ? bookmarks.rename({ type: 'bookmark', entry: hit.entry }, v)
        : commands.rename(hit.node, v);
    }),
    reg('functionBookmarks.editBookmarkTags', async (arg?: unknown, value?: unknown) => {
      const v = stringArg(value);
      const at = lineArg(arg);
      if (at) {
        return extras.editTags({ type: 'line', ...at }, v);
      }
      if (isTreeNodeArg(arg)) {
        if (isBookmarkNode(arg)) {
          return bookmarks.editTags(arg, v);
        }
        if (arg.type === 'favorite' || arg.type === 'symbol') {
          return commands.editTags(arg, v);
        }
        return undefined;
      }
      const hit = await resolveCursorBookmark();
      if (!hit) {
        noBookmarkAtCursor();
        return undefined;
      }
      return hit.kind === 'line'
        ? bookmarks.editTags({ type: 'bookmark', entry: hit.entry }, v)
        : commands.editTags(hit.node, v);
    }),
    reg('functionBookmarks.removeBookmark', async (arg?: unknown) => {
      if (isTreeNodeArg(arg)) {
        if (isBookmarkNode(arg)) {
          return bookmarks.remove(arg);
        }
        if (arg.type === 'favorite' || arg.type === 'symbol') {
          return commands.setFavorite(arg, false);
        }
        return undefined;
      }
      const hit = await resolveCursorBookmark();
      if (!hit) {
        noBookmarkAtCursor();
        return undefined;
      }
      return hit.kind === 'line'
        ? bookmarks.remove({ type: 'bookmark', entry: hit.entry })
        : commands.setFavorite(hit.node, false);
    }),
    reg('functionBookmarks.undoLastRemove', () => removalUndo.undoLast()),
    reg('functionBookmarks.moveBookmarkToCursor', (node?: TreeNode) => {
      if (node !== undefined && !isBookmarkNode(node)) {
        return undefined;
      }
      return bookmarks.moveToCursor(node);
    }),
    // 行號區右鍵（{ lineNumber, uri }，第二參數是 { preserveFocus }）；測試與程式呼叫可在第二參數直接指定書籤 id
    reg('functionBookmarks.moveBookmarkHere', (arg?: unknown, bookmarkId?: unknown) => {
      const at = lineArg(arg);
      return at ? bookmarks.moveHere(at, stringArg(bookmarkId)) : bookmarks.moveToCursor();
    }),
    reg('functionBookmarks.clearBookmarksInFile', (arg?: vscode.Uri | { uri?: vscode.Uri }) =>
      bookmarks.clearFile(arg instanceof vscode.Uri ? arg : arg?.uri),
    ),
    branches.onDidChange(() => updateBranchLabel()),
    reg('functionBookmarks.setBookmarkBranchOnly', (node?: TreeNode) =>
      setBranchScope(store, bookmarks.entryOf(isBookmarkNode(node) ? node : undefined), true),
    ),
    reg('functionBookmarks.setBookmarkAllBranches', (node?: TreeNode) =>
      setBranchScope(store, bookmarks.entryOf(isBookmarkNode(node) ? node : undefined), false),
    ),
    reg('functionBookmarks.hideNotOnBranch', () => setHideAway(true)),
    reg('functionBookmarks.showNotOnBranch', () => setHideAway(false)),
    reg('functionBookmarks.cleanBranchRecords', (picked?: unknown) =>
      cleanBranchRecords(store, branches, external, stringArrayArg(picked)),
    ),
    store.onDidChange(() => {
      updateSourceContext();
      void updateCursorBookmarkContext();
    }),
    favorites.onDidChange(() => void updateCursorBookmarkContext()),
    ...registerShareCommands({ store, favorites, branches, service, bookmarks }),
    // 給 AI Agent：Skill 說明書＋CLI；側邊欄 … 選單會傳入選取中的樹節點，只接受一般選項物件
    reg('functionBookmarks.setUpAiSkill', (arg?: unknown) =>
      skillSetup.run(plainOptions<{ folder?: vscode.WorkspaceFolder; target?: SkillTargetId }>(arg, ['folder', 'target']) ?? {}),
    ),
    reg('functionBookmarks.groupBookmarksBySource', () => applyViewState(provider.filterMode, 'source')),
    // 書籤組：參數是組名時直接切換（空字串回到全部；測試與 AI 用），其他（例如側邊欄傳入的節點）開選單
    reg('functionBookmarks.chooseBookmarkSet', (arg?: unknown) =>
      typeof arg === 'string' ? store.setActiveSet(arg ? validSetName(arg) ?? store.activeSet : undefined) : chooseBookmarkSet(store),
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
    reg('functionBookmarks.clearAllBookmarks', () => bookmarks.clearAll()),
    // M7：數字快速書籤、顏色、暫時隱藏圖示
    ...registerExtrasCommands(extras),
    reg('functionBookmarks.hideBookmarkIcons', () => setIconsHidden(true)),
    reg('functionBookmarks.showBookmarkIcons', () => setIconsHidden(false)),
    reg('functionBookmarks.toggleBookmarkIcons', () => setIconsHidden(!gutter.hidden)),
    // M8：測試偵測規則
    reg('functionBookmarks.testDetectionRules', (keep?: boolean) => ruleTester.toggle(keep === true)),
    reg('functionBookmarks.stopTestingDetectionRules', () => ruleTester.stop()),
    reg('functionBookmarks.nextBookmark', () => bookmarks.go(1)),
    reg('functionBookmarks.previousBookmark', () => bookmarks.go(-1)),
    reg('functionBookmarks.searchBookmarks', () =>
      searchMarks(store, favorites, {
        hideNotOnBranch: provider.hideNotOnBranch,
        openFavorite: (fav) => commands.openFavorite(fav),
      }),
    ),
    reg('functionBookmarks.showBookmarksOnly', () => applyViewState('bookmarks')),
    reg('functionBookmarks.groupBookmarksByTag', () => applyViewState(provider.filterMode, 'tag')),
    reg('functionBookmarks.groupBookmarksByFile', () => applyViewState(provider.filterMode, 'file')),
    reg('functionBookmarks.sortFileBookmarksByTitle', (arg?: unknown) => {
      const key = fileGroupKey(arg);
      return key ? provider.setFileSort(key, 'title') : undefined;
    }),
    reg('functionBookmarks.sortFileBookmarksByCreated', (arg?: unknown) => {
      const key = fileGroupKey(arg);
      return key ? provider.setFileSort(key, 'created') : undefined;
    }),
    reg('functionBookmarks.sortFileBookmarksByLine', (arg?: unknown) => {
      const key = fileGroupKey(arg);
      return key ? provider.setFileSort(key, 'line') : undefined;
    }),
    reg('functionBookmarks.goToReferenceLine', (node?: TreeNode) => commands.goToReferenceLine(node)),
    reg('functionBookmarks.goToParentBlock', (node?: TreeNode) => commands.goToParentBlock(node)),
    reg('functionBookmarks.showAll', () => applyViewState('all')),
    reg('functionBookmarks.searchFunctions', () => searchFunctions(project, service, store)),
    vscode.window.onDidChangeActiveTextEditor(() => {
      lastRevealed = undefined;
      void updateCursorBookmarkContext();
      scheduleRefresh(0);
    }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document === vscode.window.activeTextEditor?.document && e.contentChanges.length) {
        scheduleRefresh();
      }
    }),
    vscode.workspace.onDidCloseTextDocument((d) => {
      if (provider.currentFile && provider.currentFile.uri.toString() === d.uri.toString()) {
        scheduleRefresh(0);
      }
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(SECTION)) {
        service.invalidate();
        favorites.schedule(0);
        gutter.schedule(0);
        scheduleRefresh(0);
      }
    }),
    vscode.window.onDidChangeTextEditorSelection((e) => {
      if (e.textEditor !== vscode.window.activeTextEditor) {
        return;
      }
      void updateCursorBookmarkContext();
      if (cursorTimer) {
        clearTimeout(cursorTimer);
      }
      cursorTimer = setTimeout(followCursor, 150);
    }),
    treeView.onDidChangeSelection((e) => {
      const sel = e.selection[0];
      if (sel) {
        lastSelected = sel;
        // 選取換到別的項目：清掉「上次標示」的紀錄，之後游標回到原位置時才會再標示
        if (provider.nodeId(sel) !== lastRevealed) {
          lastRevealed = undefined;
        }
      }
    }),
    treeView.onDidExpandElement((e) => provider.setExpanded(e.element, true)),
    treeView.onDidCollapseElement((e) => provider.setExpanded(e.element, false)),
    treeView.onDidChangeVisibility((e) => {
      if (e.visible) {
        lastRevealed = undefined;
        scheduleRefresh(0);
      }
    }),
    { dispose: () => [refreshTimer, cursorTimer].forEach((t) => t && clearTimeout(t)) },
  );

  activeDeactivate = async () => {
    await Promise.all([
      store.flush().catch(() => undefined),
      external.flushPersist().catch(() => undefined),
    ]);
  };
  startup.record('registerAndState', performance.now() - setupStart);
  startup.record('activate.total', startup.elapsed());
  // 書籤清單已在 store.init() 後立即可用；函式書籤驗證、目前檔案偵測、外部變動檢查與另一端存放檢查改在背景執行，不阻擋啟動
  void startup.measure('favorites.background', () => favorites.refresh());
  void startup.measure('refreshNow.background', () => refreshNow());
  void startup.measure('external.init', () => external.init());
  void startup.measure('storage.checkOpposite', () => store.checkOppositeStorage());
  void checkManifestLocale(context).catch(() => undefined);
  return {
    provider,
    store,
    favorites,
    commands,
    bookmarks,
    removalUndo,
    tracker,
    external,
    branches,
    reconciler,
    gutter,
    extras,
    statusBar,
    ruleTester,
    notes,
    searchBox,
    skillSetup,
    skillRefreshReady,
    refreshNow,
    followCursor,
    updateCursorBookmarkContext,
    treeView,
    collectProjectSymbols: () => collectProjectSymbols(project, service, store),
    extendMarkdownIt: (md: unknown) =>
      // 已經裝了 Markdown Preview Mermaid Support 就交給它，避免重複繪圖
      vscode.extensions.getExtension('bierner.markdown-mermaid') ? md : mermaidPlugin(md),
    startupTimings: startup.timings,
    recreateProvider: () =>
      new FunctionTreeProvider(service, store, favorites, project, resolver, context.workspaceState, (uri) => notes.isNoteDocument(uri)),
    recreateStore: () => new MarkStore(context),
  };
}

/** 從套件根目錄讀取 `package.nls*.json`；檔案不存在或格式錯誤時靜默回傳 `undefined`。 */
async function readExtensionNls(extensionUri: vscode.Uri, fileName: string): Promise<NlsBundle | undefined> {
  try {
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(extensionUri, fileName));
    const parsed: unknown = JSON.parse(stripBom(new TextDecoder().decode(bytes)));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as NlsBundle) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 在背景檢查套件描述層（`package.nls.*.json`）是否因安裝／更新後熱重啟而未套用翻譯。
 * 讀檔失敗、英文介面或無對應語系時靜默略過；確認誤落回英文時提示使用者重新載入視窗。
 */
async function checkManifestLocale(context: vscode.ExtensionContext): Promise<void> {
  const language = vscode.env.language;
  const candidates = nlsLocaleCandidates(language);
  if (candidates.length === 0) {
    return;
  }

  let matchedTag: string | undefined;
  let localeNls: NlsBundle | undefined;
  for (const tag of candidates) {
    const bundle = await readExtensionNls(context.extensionUri, `package.nls.${tag}.json`);
    if (bundle) {
      matchedTag = tag;
      localeNls = bundle;
      break;
    }
  }
  if (!matchedTag || !localeNls) {
    return;
  }

  const defaultNls = await readExtensionNls(context.extensionUri, 'package.nls.json');
  if (!defaultNls) {
    return;
  }

  if (
    !isManifestLocalizationMissing({
      language,
      packageJSON: context.extension.packageJSON,
      defaultNls,
      localeBundles: { [matchedTag]: localeNls },
    })
  ) {
    return;
  }

  const reload = vscode.l10n.t('Reload Window');
  const pick = await vscode.window.showInformationMessage(
    vscode.l10n.t(
      'Function Bookmarks was just installed or updated, so its menus and commands are temporarily shown in English. Reload the window to restore the display language.',
    ),
    reload,
  );
  if (pick === reload) {
    await vscode.commands.executeCommand('workbench.action.reloadWindow');
  }
}

export function deactivate(): Promise<void> {
  const fn = activeDeactivate;
  activeDeactivate = undefined;
  return fn ? fn() : Promise.resolve();
}
