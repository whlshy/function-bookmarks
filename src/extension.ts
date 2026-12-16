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
  skillRefreshReady: Promise<void>;
  refreshNow(): Promise<void>;
  followCursor(): SymbolNode | BookmarkNode | FavoriteNode | undefined;
  updateCursorBookmarkContext(): Promise<boolean>;
  treeView: vscode.TreeView<TreeNode>;
  collectProjectSymbols(): ReturnType<typeof collectProjectSymbols>;
  extendMarkdownIt(md: unknown): unknown;
  startupTimings: StartupTiming[];
  recreateProvider(): FunctionTreeProvider;
  recreateStore(): MarkStore;
}

let activeDeactivate: (() => Promise<void>) | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<ExtensionApi> {
  const startup = new StartupLog();
  context.subscriptions.push(startup);
  const service = new SymbolService();
  const store = new MarkStore(context);
  const branches = new BranchService();
  store.branchOf = (folder) => branches.name(folder);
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

  store.setHiddenSources(context.workspaceState.get<string[]>(STATE_HIDDEN_SOURCES, []));
  store.onSourceFilterChanged = (hidden) => void context.workspaceState.update(STATE_HIDDEN_SOURCES, hidden);
  const updateSourceContext = () => {
    void vscode.commands.executeCommand('setContext', 'functionBookmarks.hasSources', store.sources().length > 0);
    void vscode.commands.executeCommand('setContext', 'functionBookmarks.sourceFiltered', store.hiddenSourceList.length > 0);
    updateBranchLabel();
  };
  updateSourceContext();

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

  let lastSelected: TreeNode | undefined;
  const selectionPointsTo = (uri: vscode.Uri, path: string, line: number): boolean => {
    const sel = treeView.selection[0] ?? lastSelected;
    if (sel?.type === 'bookmark') {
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

  const hasCollapsedAncestor = (node: TreeNode): boolean => {
    for (let p = provider.getParent(node); p; p = provider.getParent(p)) {
      if (provider.isExpanded(p) === false) {
        return true;
      }
    }
    return false;
  };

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
      if (node instanceof vscode.Uri) {
        return bookmarks.entryOf(undefined) ? bookmarks.editNote() : commands.editNote(undefined);
      }
      if (node !== undefined) {
        return isBookmarkNode(node) ? bookmarks.editNote(node) : commands.editNote(node as TreeNode);
      }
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
    reg(HOVER_ACTION, async (arg: HoverActionArg) => {
      const uri = vscode.Uri.parse(arg.uri);
      if (arg.action === 'toggle') {
        const result = await commands.toggleFavoriteAt(uri, arg.path, arg.kind as SymbolKindName, arg.line);
        await vscode.commands.executeCommand('editor.action.hideHover').then(undefined, () => undefined);
        if (result !== 'added') {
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
        await vscode.commands.executeCommand('editor.action.hideHover').then(undefined, () => undefined);
        return commands.editTags(node);
      }
      return arg.action === 'rename' ? commands.rename(node) : commands.editNote(node);
    }),
    reg(COMMANDS.revealLine, (uri: vscode.Uri, line: number) => revealLine(uri, line)),
    reg(COMMANDS.openBookmark, (arg?: unknown) => bookmarks.openBookmark(arg)),
    reg('functionBookmarks.toggleBookmark', (arg?: unknown) => bookmarks.toggle(lineArg(arg))),
    reg('functionBookmarks.addLabeledBookmark', (arg?: unknown) => bookmarks.addLabeled(undefined, lineArg(arg))),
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
    reg('functionBookmarks.setUpAiSkill', (arg?: unknown) =>
      skillSetup.run(plainOptions<{ folder?: vscode.WorkspaceFolder; target?: SkillTargetId }>(arg, ['folder', 'target']) ?? {}),
    ),
    reg('functionBookmarks.groupBookmarksBySource', () => applyViewState(provider.filterMode, 'source')),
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
    ...registerExtrasCommands(extras),
    reg('functionBookmarks.hideBookmarkIcons', () => setIconsHidden(true)),
    reg('functionBookmarks.showBookmarkIcons', () => setIconsHidden(false)),
    reg('functionBookmarks.toggleBookmarkIcons', () => setIconsHidden(!gutter.hidden)),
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
      vscode.extensions.getExtension('bierner.markdown-mermaid') ? md : mermaidPlugin(md),
    startupTimings: startup.timings,
    recreateProvider: () =>
      new FunctionTreeProvider(service, store, favorites, project, resolver, context.workspaceState, (uri) => notes.isNoteDocument(uri)),
    recreateStore: () => new MarkStore(context),
  };
}

async function readExtensionNls(extensionUri: vscode.Uri, fileName: string): Promise<NlsBundle | undefined> {
  try {
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(extensionUri, fileName));
    const parsed: unknown = JSON.parse(stripBom(new TextDecoder().decode(bytes)));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as NlsBundle) : undefined;
  } catch {
    return undefined;
  }
}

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
