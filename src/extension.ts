import * as vscode from 'vscode';
import { SkillSetup } from './ai/skillSetup';
import { registerBookmarkActions } from './app/bookmarkActions';
import { showFolderAway } from './app/folderAwayNotice';
import { CursorSync } from './app/cursorSync';
import { checkManifestLocale } from './app/localePrompt';
import { createSearchBox } from './app/search';
import { Services, VIEW_ID } from './app/services';
import { registerViewActions } from './app/viewActions';
import { ViewState } from './app/viewState';
import { BookmarkCommands } from './bookmarks/commands';
import { BookmarkExtras } from './bookmarks/extras';
import { registerExtrasCommands } from './bookmarks/extrasCommands';
import { ExternalChangeWatcher } from './bookmarks/externalWatcher';
import { watchGitHead } from './bookmarks/gitHead';
import { BookmarkRemovalUndo } from './bookmarks/removalUndo';
import { BookmarkTracker } from './bookmarks/tracker';
import { Commands } from './commands';
import { TemplateResolver } from './django/resolver';
import { BranchService } from './git/branchService';
import { mermaidPlugin } from './markdown/mermaid';
import { registerShareCommands } from './share/shareCommands';
import { ReconcileWatcher } from './storage/reconcileWatcher';
import { MarkStore } from './storage/store';
import { SymbolHistory } from './storage/symbolHistory';
import { FavoritesModel } from './symbols/favorites';
import { ProjectFiles } from './symbols/projectFiles';
import { SymbolService } from './symbols/symbolService';
import { FileEvents } from './util/fileEvents';
import { FolderPresence } from './util/folderPresence';
import { StartupLog, StartupTiming } from './util/startupLog';
import { FavoriteGutter } from './views/gutter';
import { BookmarkHoverProvider } from './views/hover';
import { NoteEditor } from './views/noteEditor';
import { RuleTester } from './views/ruleTester';
import { collectProjectSymbols } from './views/search';
import { BookmarkStatusBar } from './views/statusBar';
import { BookmarkNode, FavoriteNode, FunctionTreeProvider, SymbolNode, TreeNode } from './views/tree';

const SKILL_REFRESH_DELAY_MS = 5000;

export interface ExtensionApi extends Services {
  presence: FolderPresence;
  tracker: BookmarkTracker;
  reconciler: ReconcileWatcher;
  symbolHistory: SymbolHistory;
  statusBar: BookmarkStatusBar;
  skillRefreshReady: Promise<void>;
  refreshNow(): Promise<void>;
  followCursor(): SymbolNode | BookmarkNode | FavoriteNode | undefined;
  updateCursorBookmarkContext(): Promise<boolean>;
  collectProjectSymbols(): ReturnType<typeof collectProjectSymbols>;
  extendMarkdownIt(md: unknown): unknown;
  startupTimings: StartupTiming[];
  recreateProvider(): FunctionTreeProvider;
  recreateStore(): MarkStore;
}

let activeDeactivate: (() => Promise<void>) | undefined;

function refreshSkillsLater(skillSetup: SkillSetup): { ready: Promise<void>; dispose: () => void } {
  let finish!: () => void;
  const ready = new Promise<void>((resolve) => (finish = resolve));
  const timer = setTimeout(() => void skillSetup.refreshInstalled().catch(() => undefined).finally(finish), SKILL_REFRESH_DELAY_MS);
  return {
    ready,
    dispose: () => {
      clearTimeout(timer);
      finish();
    },
  };
}

function finishInBackground(startup: StartupLog, { favorites, external, store }: Services, cursor: CursorSync): void {
  void startup.measure('favorites.background', () => favorites.refresh());
  void startup.measure('refreshNow.background', () => cursor.refreshNow());
  void startup.measure('external.init', () => external.init());
  void startup.measure('storage.checkOpposite', () => store.checkOppositeStorage());
}

export async function activate(context: vscode.ExtensionContext): Promise<ExtensionApi> {
  const startup = new StartupLog();
  const files = new FileEvents();
  const service = new SymbolService(files);
  const presence = new FolderPresence();
  context.subscriptions.push(startup, files, service, presence, showFolderAway(presence));
  const store = new MarkStore(context, presence);
  const branches = new BranchService(presence);
  store.branchOf = (folder) => branches.name(folder);
  await Promise.all([
    startup.measure('store.init', () => store.init()),
    startup.measure('branches.refresh', () => branches.refresh()),
  ]);
  const setupStart = performance.now();

  const symbolHistory = new SymbolHistory(context.workspaceState);
  const favorites = new FavoritesModel(store, service, files, presence, symbolHistory);
  const project = new ProjectFiles(files, presence);
  const resolver = new TemplateResolver(service);
  const notes = new NoteEditor(context.storageUri ?? context.globalStorageUri, context.workspaceState, store);
  const createProvider = () =>
    new FunctionTreeProvider(service, store, favorites, project, resolver, context.workspaceState, (uri) => notes.isNoteDocument(uri));
  const provider = createProvider();
  const removalUndo = new BookmarkRemovalUndo(store, service);
  const commands = new Commands(service, store, resolver, notes, removalUndo);
  const bookmarks = new BookmarkCommands(store, service, notes, favorites, () => provider.searchMatcher(), removalUndo);
  const tracker = new BookmarkTracker(store, service);
  const external = new ExternalChangeWatcher(store, service, context.workspaceState, branches, files, presence);
  tracker.handledByDiff = (e, changes) => external.handlesByDiff(e, changes);
  tracker.beforeRefreshAnchors = (doc) => external.flushEditorChanges(doc);
  const reconciler = new ReconcileWatcher(store, service, symbolHistory);
  const gutter = new FavoriteGutter(context.extensionUri, service, store);
  const hover = new BookmarkHoverProvider(service, store);
  const openFavorite: ConstructorParameters<typeof BookmarkExtras>[4] = (fav, options) => commands.openFavorite(fav, options);
  const extras = new BookmarkExtras(store, service, favorites, bookmarks, openFavorite, () => gutter.update());
  const statusBar = new BookmarkStatusBar(store, favorites, gutter);
  const ruleTester = new RuleTester(service);
  const treeView = vscode.window.createTreeView<TreeNode>(VIEW_ID, { treeDataProvider: provider, showCollapseAll: true });
  const searchBox = createSearchBox(context.workspaceState, { provider, treeView, bookmarks, commands });
  const skillSetup = new SkillSetup(context);
  const skillRefresh = refreshSkillsLater(skillSetup);
  const services: Services = {
    store,
    service,
    favorites,
    project,
    provider,
    treeView,
    commands,
    bookmarks,
    extras,
    removalUndo,
    notes,
    branches,
    external,
    gutter,
    ruleTester,
    searchBox,
    skillSetup,
  };

  const view = new ViewState(services, statusBar, context.workspaceState);
  const cursor = new CursorSync(services);
  view.onViewChanged = () => cursor.forgetRevealed();
  view.restore();
  void cursor.updateContext();

  context.subscriptions.push(
    skillRefresh,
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
    symbolHistory,
    treeView,
    searchBox,
    ...registerBookmarkActions(services, cursor),
    ...registerViewActions(services, view, cursor),
    ...registerShareCommands(services),
    ...registerExtrasCommands(extras),
    ...cursor.register(),
  );

  activeDeactivate = async () => {
    await Promise.allSettled([store.saveBeforeClosing(), external.flushPersist(), symbolHistory.flush()]);
  };
  startup.record('registerAndState', performance.now() - setupStart);
  startup.record('activate.total', startup.elapsed());
  finishInBackground(startup, services, cursor);
  void checkManifestLocale(context).catch(() => undefined);
  return {
    ...services,
    presence,
    tracker,
    reconciler,
    symbolHistory,
    statusBar,
    skillRefreshReady: skillRefresh.ready,
    refreshNow: () => cursor.refreshNow(),
    followCursor: () => cursor.follow(),
    updateCursorBookmarkContext: () => cursor.updateContext(),
    collectProjectSymbols: () => collectProjectSymbols(project, service, store),
    extendMarkdownIt: (md: unknown) => (vscode.extensions.getExtension('bierner.markdown-mermaid') ? md : mermaidPlugin(md)),
    startupTimings: startup.timings,
    recreateProvider: createProvider,
    recreateStore: () => new MarkStore(context, presence),
  };
}

export function deactivate(): Promise<void> {
  const fn = activeDeactivate;
  activeDeactivate = undefined;
  return fn ? fn() : Promise.resolve();
}
