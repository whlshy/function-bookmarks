import * as path from 'path';
import * as vscode from 'vscode';
import { BookmarkItem, compareItems, itemSource, itemTags, shownBookmarkItems } from '../bookmarks/unified';
import { BookmarkQuery, isEmptyQuery, matchesQuery, parseQuery } from '../bookmarks/filter';
import { FileBookmarkSort } from '../bookmarks/sort';
import { findInnermost } from '../detection/engine';
import { DetectedSymbol, SymbolKindName } from '../detection/types';
import { OverrideInfo, TemplateResolver } from '../django/resolver';
import { MarkStore } from '../storage/store';
import { openDocumentFor } from '../symbols/documentSource';
import { FavoritesModel, ResolvedFavorite } from '../symbols/favorites';
import { ProjectFiles } from '../symbols/projectFiles';
import { DirTree } from '../symbols/projectTree';
import { FileSymbols, SymbolService } from '../symbols/symbolService';
import { basenamePosix } from '../util/paths';
import { toggleBookmarkKey } from '../util/shortcuts';
import { sameUri, uriKey } from '../util/uris';
import { bmGroupId, bookmarkNodeId, favoriteNodeId, TreeItemFactory } from './treeItems';
import {
  AUTO_COLLAPSE_BOOKMARKS,
  AUTO_COLLAPSE_GROUPS,
  BmGroupNode,
  BookmarkGrouping,
  BookmarkNode,
  DirNode,
  FavoriteNode,
  FileNode,
  FilterMode,
  SearchNode,
  SectionId,
  SetNode,
  SectionNode,
  SymbolNode,
  TreeNode,
  WsFolderNode,
} from './treeNodes';
import { compareBookmarkItemsByCreated, compareBookmarkItemsByTitle, distinctCount, searchFields } from './treeSearch';
import { computeBookmarksSignature, sameSymbolDisplayTree, SymbolNodeLike } from './treeDiff';

export * from './treeNodes';
export { searchFields } from './treeSearch';

const EXPANSION_KEY = 'treeExpansion';
const MAX_EXPANSION = 3000;
const FILE_SORT_KEY = 'bookmarkFileSort';
const MAX_FILE_SORT = 2000;

interface ShownCache {
  version: number;
  favorites: readonly ResolvedFavorite[];
  hideNotOnBranch: boolean;
  activeSet: string | undefined;
  branchKey: string;
  items: BookmarkItem[];
  queryText?: string;
  matched?: BookmarkItem[];
}

export class FunctionTreeProvider implements vscode.TreeDataProvider<TreeNode>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<TreeNode | TreeNode[] | undefined>();
  readonly onDidChangeTreeData = this.changed.event;

  readonly searchNode: SearchNode = { type: 'search' };
  readonly setNode: SetNode = { type: 'set' };
  readonly sections: Record<SectionId, SectionNode> = {
    bookmarks: { type: 'section', section: 'bookmarks' },
    currentFile: { type: 'section', section: 'currentFile' },
    project: { type: 'section', section: 'project' },
  };

  private current?: FileSymbols;
  private currentNodes: SymbolNode[] = [];
  private fileLabel?: string;
  filterMode: FilterMode = 'all';
  bookmarkGrouping: BookmarkGrouping = 'file';
  hideNotOnBranch = false;
  private queryText = '';
  private parsedQuery: BookmarkQuery = parseQuery('');
  private disposables: vscode.Disposable[] = [];
  private expansion: Record<string, boolean>;
  private fileSort: Record<string, FileBookmarkSort>;
  private saveTimer: NodeJS.Timeout | undefined;
  private fileCounts = new Map<string, number>();
  private projectEmpty = false;
  private projectEmptyKnown = false;
  private projectCheckSeq = 0;
  private projectCheckPromise: Promise<void> | undefined;
  private projectLoaded = false;
  private projectGen = 0;
  private disposed = false;
  private hasRenderedRoot = false;
  private lastRootHasSet = false;
  private lastRootFilterMode: FilterMode = 'all';
  private lastSetSig = '';
  private lastBookmarksSig = '';
  private lastCurrentFileMarksSig = '';
  private pendingCheckBookmarks = false;
  private pendingCheckCurrentMarks = false;
  private pendingProject = false;
  private pendingExplicit = new Set<TreeNode>();
  private flushScheduled = false;
  private lastBookmarkTotalCount = 0;
  private lastBookmarkGroupCount = 0;
  private dataVersion = 0;
  private shownCache?: ShownCache;
  private readonly items: TreeItemFactory;

  constructor(
    private readonly service: SymbolService,
    private readonly store: MarkStore,
    private readonly favorites: FavoritesModel,
    private readonly project: ProjectFiles,
    private readonly resolver: TemplateResolver,
    private readonly memento?: vscode.Memento,
    private readonly isIgnoredEditor?: (uri: vscode.Uri) => boolean,
  ) {
    this.items = new TreeItemFactory({
      store,
      searching: () => this.searching,
      query: () => this.parsedQuery,
      fileSortOf: (target) => this.fileSortOf(target),
      defaultGroupState: () => this.defaultGroupCollapsibleState(),
    });
    this.expansion = { ...(memento?.get<Record<string, boolean>>(EXPANSION_KEY) ?? {}) };
    this.fileSort = {};
    const savedSort = memento?.get<Record<string, FileBookmarkSort>>(FILE_SORT_KEY);
    if (savedSort) {
      for (const [k, v] of Object.entries(savedSort)) {
        if (v === 'title' || v === 'created') {
          this.fileSort[k] = v;
        }
      }
    }
    this.lastRootHasSet = Boolean(store.activeSet);
    this.lastRootFilterMode = this.filterMode;
    this.syncBookmarkSignatures();
    this.syncCurrentFileMarksSignature();
    this.disposables.push(
      vscode.workspace.onDidSaveTextDocument((d) => void this.recount(d.uri)),
      service.onDidInvalidate((uri) => {
        if (uri) {
          void this.recount(uri);
          return;
        }
        this.fileCounts.clear();
        this.projectGen++;
        if (this.projectLoaded) {
          this.pendingProject = true;
          this.scheduleFlush();
        }
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        this.invalidateShown();
      }),
      favorites.onDidChange(() => {
        this.invalidateShown();
        this.pendingCheckBookmarks = true;
        this.scheduleFlush();
      }),
      store.onDidChange((e) => {
        this.invalidateShown();
        this.pendingCheckBookmarks = true;
        if (e?.symbolDisplayChanged !== false) {
          this.pendingCheckCurrentMarks = true;
          if (this.projectLoaded) {
            this.pendingProject = true;
          }
        }
        this.scheduleFlush();
      }),
      project.onDidChange(() => {
        this.fileCounts.clear();
        this.projectEmptyKnown = false;
        this.projectGen++;
        void this.scheduleProjectEmptyCheck();
        this.pendingProject = true;
        this.scheduleFlush();
      }),
    );
  }

  scheduleProjectEmptyCheck(): Promise<void> {
    const seq = ++this.projectCheckSeq;
    const job = (async () => {
      const has = await this.project.hasAny().catch(() => true);
      if (seq !== this.projectCheckSeq || this.disposed) {
        return;
      }
      const empty = !has;
      this.projectEmptyKnown = true;
      if (empty !== this.projectEmpty) {
        this.projectEmpty = empty;
        this.pendingProject = true;
        this.scheduleFlush();
      }
    })();
    this.projectCheckPromise = job;
    return job;
  }

  async whenProjectChecked(): Promise<void> {
    await this.projectCheckPromise;
  }

  dispose(): void {
    this.disposed = true;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      void this.memento?.update(EXPANSION_KEY, this.expansion);
    }
    [...this.disposables, this.changed].forEach((d) => d.dispose());
  }

  nodeId(node: TreeNode): string | undefined {
    switch (node.type) {
      case 'set':
        return 'set';
      case 'search':
        return 'search';
      case 'section':
        return `section:${node.section}`;
      case 'bmGroup':
        return bmGroupId(node, this.searching);
      case 'bookmark':
        return bookmarkNodeId(node);
      case 'favorite':
        return favoriteNodeId(node);
      case 'symbol':
        return node.id;
      case 'wsFolder':
        return `ws:${node.folder.uri.toString()}`;
      case 'dir':
        return `dir:${node.folder.uri.toString()}:${node.dir.path}`;
      case 'file':
        return `file:${uriKey(node.uri)}`;
    }
  }

  setExpanded(node: TreeNode, expanded: boolean): void {
    const id = this.nodeId(node);
    if (!id) {
      return;
    }
    delete this.expansion[id];
    this.expansion[id] = expanded;
    const keys = Object.keys(this.expansion);
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_EXPANSION))) {
      delete this.expansion[k];
    }
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
    }
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      void this.memento?.update(EXPANSION_KEY, this.expansion);
    }, 500);
  }

  isExpanded(node: TreeNode): boolean | undefined {
    const id = this.nodeId(node);
    return id ? this.expansion[id] : undefined;
  }

  fileSortOf(target: vscode.Uri | string): FileBookmarkSort {
    const key = typeof target === 'string' ? target : uriKey(target);
    return this.fileSort[key] ?? 'line';
  }

  async setFileSort(target: vscode.Uri | string, sort: FileBookmarkSort): Promise<void> {
    const key = typeof target === 'string' ? target : uriKey(target);
    if (this.fileSortOf(key) === sort) {
      return;
    }
    delete this.fileSort[key];
    if (sort === 'title' || sort === 'created') {
      this.fileSort[key] = sort;
      const keys = Object.keys(this.fileSort);
      for (const k of keys.slice(0, Math.max(0, keys.length - MAX_FILE_SORT))) {
        delete this.fileSort[k];
      }
    }
    await this.memento?.update(FILE_SORT_KEY, { ...this.fileSort });
    this.refreshBookmarks();
  }

  fire(): void {
    if (this.disposed) {
      return;
    }
    this.invalidateShown();
    this.pendingCheckBookmarks = false;
    this.pendingCheckCurrentMarks = false;
    this.pendingProject = false;
    this.pendingExplicit.clear();
    this.emitRoot();
  }

  refreshBookmarks(): void {
    if (this.disposed) {
      return;
    }
    this.invalidateShown();
    this.pendingCheckBookmarks = true;
    this.flushPending();
  }

  private scheduleFlush(): void {
    if (this.flushScheduled || this.disposed) {
      return;
    }
    this.flushScheduled = true;
    queueMicrotask(() => {
      this.flushScheduled = false;
      if (!this.disposed) {
        this.flushPending();
      }
    });
  }

  private rootStructureChanged(): boolean {
    return (
      Boolean(this.store.activeSet) !== this.lastRootHasSet ||
      (this.hasRenderedRoot && this.filterMode !== this.lastRootFilterMode)
    );
  }

  private emitRoot(): void {
    this.projectGen++;
    this.lastRootHasSet = Boolean(this.store.activeSet);
    this.lastRootFilterMode = this.filterMode;
    this.syncBookmarkSignatures();
    this.syncCurrentFileMarksSignature();
    this.changed.fire(undefined);
  }

  private flushPending(): void {
    const checkBookmarks = this.pendingCheckBookmarks;
    const checkCurrentMarks = this.pendingCheckCurrentMarks;
    const project = this.pendingProject;
    const explicit = [...this.pendingExplicit];
    this.pendingCheckBookmarks = false;
    this.pendingCheckCurrentMarks = false;
    this.pendingProject = false;
    this.pendingExplicit.clear();

    if (this.rootStructureChanged()) {
      this.emitRoot();
      return;
    }

    const targets = new Set<TreeNode>(explicit);
    if (checkBookmarks) {
      const { setChanged, bookmarksChanged } = this.syncBookmarkSignatures();
      if (setChanged) {
        targets.add(this.setNode);
      }
      if (bookmarksChanged) {
        targets.add(this.sections.bookmarks);
      }
    }
    if (checkCurrentMarks && this.syncCurrentFileMarksSignature()) {
      targets.add(this.sections.currentFile);
    }
    if (project) {
      targets.add(this.sections.project);
    }
    this.emitNodes(targets);
  }

  private emitNodes(targets: ReadonlySet<TreeNode>): void {
    if (!targets.size || this.disposed) {
      return;
    }
    const hasSet = Boolean(this.store.activeSet);
    const showAll = this.filterMode === 'all';
    const visible: TreeNode[] = [];
    for (const node of targets) {
      if (node === this.setNode && !hasSet) {
        continue;
      }
      if ((node === this.sections.currentFile || node === this.sections.project) && !showAll) {
        continue;
      }
      visible.push(node);
    }
    if (!visible.length) {
      return;
    }
    this.changed.fire(visible.length === 1 ? visible[0] : visible);
  }

  private syncBookmarkSignatures(): { setChanged: boolean; bookmarksChanged: boolean } {
    const shown = this.shownItems();
    const activeSet = this.store.activeSet;
    const tagColors = this.store.tagColors();
    const setSig = activeSet ? `${activeSet}\0${tagColors.get(activeSet) ?? ''}\0${shown.length}` : '';
    const matched = this.matchedItems();
    const q = this.parsedQuery;
    const queryKey = `${q.text.join('\x1f')}\0${q.tags.join('\x1f')}\0${q.authors.join('\x1f')}`;
    const bookmarksSig = computeBookmarksSignature({
      grouping: this.bookmarkGrouping,
      hideNotOnBranch: this.hideNotOnBranch,
      queryKey,
      activeSet,
      workspaceFolders: (vscode.workspace.workspaceFolders ?? []).map((f) => ({ uriKey: uriKey(f.uri), name: f.name })),
      shownCount: shown.length,
      tagColors,
      fileSortOf: (k) => this.fileSortOf(k),
      matchedItems: matched.map((i) =>
        i.kind === 'line'
          ? { kind: 'line', uriKey: uriKey(i.uri), line: i.line, bookmark: i.entry.bookmark }
          : {
              kind: 'symbol',
              uriKey: uriKey(i.uri),
              line: i.line,
              favorite: { uriKey: uriKey(i.fav.uri), status: i.fav.status, mark: i.fav.mark, symbol: i.fav.symbol },
            },
      ),
    });
    const setChanged = setSig !== this.lastSetSig;
    const bookmarksChanged = bookmarksSig !== this.lastBookmarksSig;
    this.lastSetSig = setSig;
    this.lastBookmarksSig = bookmarksSig;
    return { setChanged, bookmarksChanged };
  }

  private syncCurrentFileMarksSignature(): boolean {
    let sig = '';
    if (this.current && this.currentNodes.length) {
      const parts: string[] = [];
      const walk = (nodes: SymbolNode[]) => {
        for (const n of nodes) {
          const m = this.store.get(n.uri, n.symbol);
          const fav = !!m?.favorite && this.store.inActiveSet(m);
          parts.push(`${n.id}\x1f${fav ? '1' : '0'}\x1f${m?.alias ?? ''}\x1f${m?.note ?? ''}\x1f${fav ? (m?.addedAt ?? '') : ''}`);
          walk(n.children);
        }
      };
      walk(this.currentNodes);
      sig = parts.join('\x1e');
    }
    const changed = sig !== this.lastCurrentFileMarksSig;
    this.lastCurrentFileMarksSig = sig;
    return changed;
  }

  get query(): string {
    return this.queryText;
  }

  get searching(): boolean {
    return !isEmptyQuery(this.parsedQuery);
  }

  searchMatcher(): ((item: BookmarkItem) => boolean) | undefined {
    if (!this.searching) {
      return undefined;
    }
    const q = this.parsedQuery;
    return (item) => matchesQuery(q, searchFields(item));
  }

  setQuery(query: string): boolean {
    if (query === this.queryText) {
      return false;
    }
    this.queryText = query;
    this.parsedQuery = parseQuery(query);
    this.pendingExplicit.add(this.searchNode);
    this.pendingCheckBookmarks = true;
    this.flushPending();
    return true;
  }

  firstMatch(): BookmarkNode | FavoriteNode | undefined {
    const group = this.bookmarkChildren(this.sections.bookmarks)[0];
    return group ? this.groupChildren(group)[0] : undefined;
  }

  bookmarkNodeFor(
    uri: vscode.Uri,
    target: { kind: 'line'; id: string } | { kind: 'symbol'; path: string; kindName: SymbolKindName },
  ): BookmarkNode | FavoriteNode | undefined {
    for (const group of this.bookmarkChildren(this.sections.bookmarks)) {
      for (const node of this.groupChildren(group)) {
        if (target.kind === 'line') {
          if (node.type === 'bookmark' && node.entry.bookmark.id === target.id && sameUri(node.entry.uri, uri)) {
            return node;
          }
        } else if (
          node.type === 'favorite' &&
          sameUri(node.fav.uri, uri) &&
          node.fav.mark.path === target.path &&
          node.fav.mark.kind === target.kindName
        ) {
          return node;
        }
      }
    }
    return undefined;
  }

  get currentFile(): FileSymbols | undefined {
    return this.current;
  }

  get currentSymbolNodes(): SymbolNode[] {
    return this.currentNodes;
  }

  private refreshSeq = 0;
  private latestRefresh: Promise<boolean> = Promise.resolve(false);

  refresh(editor: vscode.TextEditor | undefined): Promise<boolean> {
    const p = this.doRefresh(editor, ++this.refreshSeq);
    this.latestRefresh = p;
    return p;
  }

  private async doRefresh(editor: vscode.TextEditor | undefined, seq: number): Promise<boolean> {
    if (editor && this.isIgnoredEditor?.(editor.document.uri)) {
      editor = undefined;
    }
    if (!editor && this.current && openDocumentFor(this.current.uri)) {
      const doc = openDocumentFor(this.current.uri)!;
      if (`v${doc.version}` === this.current.version) {
        return this.currentNodes.length > 0;
      }
      editor = vscode.window.visibleTextEditors.find((e) => e.document === doc);
      if (!editor) {
        return this.currentNodes.length > 0;
      }
    }
    if (!editor || !['file', 'untitled', 'vscode-remote', 'vscode-vfs'].includes(editor.document.uri.scheme)) {
      const hadCurrent = this.current !== undefined || this.fileLabel !== undefined || this.currentNodes.length > 0;
      this.current = undefined;
      this.fileLabel = undefined;
      this.currentNodes = [];
      if (hadCurrent) {
        this.syncCurrentFileMarksSignature();
        this.pendingExplicit.add(this.sections.currentFile);
        this.flushPending();
      }
      return false;
    }
    const doc = editor.document;
    const file = await this.service.getSymbols(doc);
    let overrides = new Map<string, OverrideInfo>();
    if (seq === this.refreshSeq && file.symbols.some((s) => s.ruleId === 'dj-extends')) {
      overrides = await this.resolver.overrides(doc.uri, file.symbols).catch(() => new Map<string, OverrideInfo>());
    }
    if (seq !== this.refreshSeq) {
      return this.latestRefresh;
    }
    const nextLabel = path.basename(doc.uri.fsPath || doc.uri.path);
    const nextNodes = this.buildSymbolNodes(file.symbols, doc.uri, this.sections.currentFile, 'current', overrides);
    if (
      this.current &&
      sameUri(this.current.uri, file.uri) &&
      this.current.source === file.source &&
      this.fileLabel === nextLabel &&
      sameSymbolDisplayTree(toComparableSymbolNodes(this.currentNodes), toComparableSymbolNodes(nextNodes))
    ) {
      this.current = file;
      syncSymbolNodes(this.currentNodes, nextNodes);
      return this.currentNodes.length > 0;
    }
    this.current = file;
    this.fileLabel = nextLabel;
    this.currentNodes = nextNodes;
    this.syncCurrentFileMarksSignature();
    this.pendingExplicit.add(this.sections.currentFile);
    this.flushPending();
    return this.currentNodes.length > 0;
  }

  private buildSymbolNodes(
    symbols: DetectedSymbol[],
    uri: vscode.Uri,
    parent: TreeNode,
    scope: 'current' | 'project',
    overrides: Map<string, OverrideInfo> = new Map(),
    counts = new Map<string, number>(),
  ): SymbolNode[] {
    return symbols.map((s) => {
      const base = `${scope}:${uriKey(uri)}::${s.kind}:${s.path}`;
      const n = counts.get(base) ?? 0;
      counts.set(base, n + 1);
      const node: SymbolNode = {
        type: 'symbol',
        scope,
        uri,
        symbol: s,
        parent,
        children: [],
        id: `${base}#${n}`,
        override: s.ruleId === 'dj-block' ? overrides.get(s.name) : undefined,
      };
      node.children = this.buildSymbolNodes(s.children, uri, node, scope, overrides, counts);
      return node;
    });
  }

  currentSymbolNode(uri: vscode.Uri, symbol: DetectedSymbol): SymbolNode {
    return { type: 'symbol', scope: 'current', uri, symbol, parent: this.sections.currentFile, children: [], id: '' };
  }

  nodeAt(line: number): SymbolNode | undefined {
    if (!this.current) {
      return undefined;
    }
    const target = findInnermost(this.current.symbols, line);
    if (!target) {
      return undefined;
    }
    const walk = (nodes: SymbolNode[]): SymbolNode | undefined => {
      for (const n of nodes) {
        if (n.symbol === target) {
          return n;
        }
        const hit = walk(n.children);
        if (hit) {
          return hit;
        }
      }
      return undefined;
    };
    return walk(this.currentNodes);
  }

  async getChildren(element?: TreeNode): Promise<TreeNode[]> {
    if (!element) {
      const firstRender = !this.hasRenderedRoot;
      this.hasRenderedRoot = true;
      this.lastRootHasSet = Boolean(this.store.activeSet);
      this.lastRootFilterMode = this.filterMode;
      if (firstRender && !this.flushScheduled) {
        this.syncBookmarkSignatures();
        this.syncCurrentFileMarksSignature();
      }
      const top: TreeNode[] = this.store.activeSet ? [this.setNode, this.searchNode] : [this.searchNode];
      if (this.filterMode === 'bookmarks') {
        return [...top, this.sections.bookmarks];
      }
      return [...top, this.sections.bookmarks, this.sections.currentFile, this.sections.project];
    }
    switch (element.type) {
      case 'section':
        return this.sectionChildren(element);
      case 'bmGroup':
        return this.groupChildren(element);
      case 'symbol':
        return element.children;
      case 'wsFolder': {
        const files = await this.project.list(element.folder);
        return this.withCounts(this.dirChildren(element.folder, files.tree, element));
      }
      case 'dir':
        return this.withCounts(this.dirChildren(element.folder, element.dir, element));
      case 'file': {
        const file = await this.service.getForUri(element.uri);
        return file ? this.buildSymbolNodes(file.symbols, element.uri, element, 'project') : [];
      }
      default:
        return [];
    }
  }

  private async sectionChildren(section: SectionNode): Promise<TreeNode[]> {
    if (section.section === 'currentFile') {
      return this.currentNodes;
    }
    if (section.section === 'bookmarks') {
      return this.bookmarkChildren(section);
    }
    this.projectLoaded = true;
    const folders = vscode.workspace.workspaceFolders ?? [];
    const lists = await Promise.all(folders.map((f) => this.project.list(f)));
    const empty = lists.every((l) => l.rels.length === 0);
    this.projectEmptyKnown = true;
    if (empty !== this.projectEmpty) {
      this.projectEmpty = empty;
      setTimeout(() => {
        if (!this.disposed) {
          this.emitNodes(new Set([this.sections.project]));
        }
      }, 0);
    }
    if (folders.length === 1) {
      return this.withCounts(this.dirChildren(folders[0], lists[0].tree, section));
    }
    return folders.map((folder) => ({ type: 'wsFolder', folder, parent: section }) as WsFolderNode);
  }

  private withCounts(nodes: TreeNode[]): TreeNode[] {
    const files = nodes.filter((n): n is FileNode => n.type === 'file' && !this.fileCounts.has(uriKey(n.uri)));
    if (files.length) {
      const job = this.countFiles(files);
      this.counting.add(job);
      void job.finally(() => this.counting.delete(job));
    }
    return nodes;
  }

  private async recount(uri: vscode.Uri): Promise<void> {
    const key = uriKey(uri);
    const before = this.fileCounts.get(key);
    if (before === undefined) {
      return;
    }
    const file = await this.service.getForUri(uri).catch(() => undefined);
    if (this.disposed || this.fileCounts.get(key) !== before) {
      return;
    }
    const now = file?.symbols.length ?? 0;
    this.fileCounts.set(key, now);
    if ((before === 0) !== (now === 0)) {
      this.pendingProject = true;
      this.scheduleFlush();
    }
  }

  private counting = new Set<Promise<void>>();

  async whenCounted(): Promise<void> {
    while (this.counting.size) {
      await Promise.all([...this.counting]);
    }
  }

  private async countFiles(files: FileNode[]): Promise<void> {
    const gen = this.projectGen;
    for (let i = 0; i < files.length; i += 16) {
      const empty: FileNode[] = [];
      await Promise.all(
        files.slice(i, i + 16).map(async (f) => {
          const r = await this.service.getForUri(f.uri).catch(() => undefined);
          const n = r?.symbols.length ?? 0;
          this.fileCounts.set(uriKey(f.uri), n);
          if (n === 0) {
            empty.push(f);
          }
        }),
      );
      if (empty.length && !this.disposed && gen === this.projectGen && this.filterMode === 'all') {
        const visible = empty.filter((f) => !this.hasCollapsedAncestor(f));
        if (visible.length) {
          this.changed.fire(visible);
        }
      }
    }
  }

  private hasCollapsedAncestor(node: TreeNode): boolean {
    for (let p = this.getParent(node); p; p = this.getParent(p)) {
      if (this.isExpanded(p) === false) {
        return true;
      }
    }
    return false;
  }

  private dirChildren(folder: vscode.WorkspaceFolder, dir: DirTree, parent: TreeNode): TreeNode[] {
    return [
      ...dir.dirs.map((d) => ({ type: 'dir', folder, dir: d, parent }) as DirNode),
      ...dir.files.map((rel) => ({ type: 'file', folder, rel, uri: this.store.uriOf(folder, rel), parent }) as FileNode),
    ];
  }

  getParent(element: TreeNode): TreeNode | undefined {
    return element.type === 'section' || element.type === 'search' || element.type === 'set' ? undefined : element.parent;
  }

  private invalidateShown(): void {
    this.dataVersion++;
    this.shownCache = undefined;
  }

  private branchKey(): string {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) {
      return '';
    }
    if (folders.length === 1) {
      return this.store.branchOf(folders[0]) ?? '';
    }
    return folders.map((f) => this.store.branchOf(f) ?? '').join('\0');
  }

  private shownEntry(): ShownCache {
    const favs = this.favorites.all;
    const hide = this.hideNotOnBranch;
    const activeSet = this.store.activeSet;
    const branchKey = this.branchKey();
    const c = this.shownCache;
    if (
      c &&
      c.version === this.dataVersion &&
      c.favorites === favs &&
      c.hideNotOnBranch === hide &&
      c.activeSet === activeSet &&
      c.branchKey === branchKey
    ) {
      return c;
    }
    const next: ShownCache = {
      version: this.dataVersion,
      favorites: favs,
      hideNotOnBranch: hide,
      activeSet,
      branchKey,
      items: shownBookmarkItems(this.store, this.favorites, { includeNotOnBranch: !hide }),
    };
    this.shownCache = next;
    return next;
  }

  private shownItems(): BookmarkItem[] {
    return this.shownEntry().items;
  }

  private matchedItems(): BookmarkItem[] {
    const entry = this.shownEntry();
    if (!this.searching) {
      return entry.items;
    }
    if (entry.queryText === this.queryText && entry.matched) {
      return entry.matched;
    }
    const match = this.searchMatcher();
    const matched = match ? entry.items.filter(match) : entry.items;
    entry.queryText = this.queryText;
    entry.matched = matched;
    return matched;
  }

  private fileComparator(key: string): (a: BookmarkItem, b: BookmarkItem) => number {
    const sort = this.fileSortOf(key);
    if (sort === 'title') {
      return compareBookmarkItemsByTitle;
    }
    if (sort === 'created') {
      return compareBookmarkItemsByCreated;
    }
    return compareItems;
  }

  private groupChildren(group: BmGroupNode): (BookmarkNode | FavoriteNode)[] {
    const items = group.by === 'file' ? [...group.items].sort(this.fileComparator(group.key)) : group.items;
    return items.map((i) =>
      i.kind === 'line'
        ? ({ type: 'bookmark', entry: i.entry, parent: group } as BookmarkNode)
        : ({ type: 'favorite', fav: i.fav, parent: group } as FavoriteNode),
    );
  }

  private bookmarkChildren(section: SectionNode): BmGroupNode[] {
    const all = [...this.matchedItems()].sort(compareItems);
    const groups = new Map<string, BmGroupNode>();
    const add = (key: string, e: BookmarkItem, extra: Partial<BmGroupNode>) => {
      let g = groups.get(key);
      if (!g) {
        g = { type: 'bmGroup', key, by: this.bookmarkGrouping, items: [], parent: section, ...extra };
        groups.set(key, g);
      }
      g.items.push(e);
    };
    for (const e of all) {
      if (this.bookmarkGrouping === 'source') {
        add(itemSource(e), e, {});
      } else if (this.bookmarkGrouping === 'tag') {
        const tags = itemTags(e);
        const wanted = this.parsedQuery.tags;
        const shown = wanted.length ? tags.filter((t) => wanted.some((w) => t.toLowerCase().includes(w))) : tags;
        for (const tag of shown.length ? shown : ['']) {
          add(tag, e, {});
        }
      } else {
        add(uriKey(e.uri), e, { uri: e.uri, rel: e.file, folder: e.folder });
      }
    }
    const list = [...groups.values()];
    this.lastBookmarkTotalCount = all.length;
    this.lastBookmarkGroupCount = list.length;
    if (this.bookmarkGrouping === 'source') {
      return list.sort((a, b) => (a.key === '' ? -1 : b.key === '' ? 1 : a.key.localeCompare(b.key)));
    }
    if (this.bookmarkGrouping === 'tag') {
      return list.sort((a, b) => (a.key === '' ? 1 : b.key === '' ? -1 : a.key.localeCompare(b.key)));
    }
    for (const g of list) {
      if (this.fileSortOf(g.key) !== 'line') {
        g.items.sort(this.fileComparator(g.key));
      }
    }
    const multiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
    return list.sort(
      (a, b) =>
        (multiRoot ? (a.folder?.name ?? '').localeCompare(b.folder?.name ?? '') : 0) ||
        (a.rel ?? '').localeCompare(b.rel ?? ''),
    );
  }

  private defaultGroupCollapsibleState(): vscode.TreeItemCollapsibleState {
    if (this.searching) {
      return vscode.TreeItemCollapsibleState.Expanded;
    }
    return this.lastBookmarkTotalCount > AUTO_COLLAPSE_BOOKMARKS || this.lastBookmarkGroupCount >= AUTO_COLLAPSE_GROUPS
      ? vscode.TreeItemCollapsibleState.Collapsed
      : vscode.TreeItemCollapsibleState.Expanded;
  }

  getTreeItem(element: TreeNode): vscode.TreeItem {
    const item = this.buildItem(element);
    const saved = item.id ? this.expansion[item.id] : undefined;
    if (saved !== undefined && item.collapsibleState !== vscode.TreeItemCollapsibleState.None) {
      item.collapsibleState = saved ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed;
    }
    return item;
  }

  private buildItem(element: TreeNode): vscode.TreeItem {
    switch (element.type) {
      case 'set':
        return this.items.setItem(this.store.activeSet ?? '', this.shownItems().length);
      case 'search':
        return this.items.searchItem(this.queryText);
      case 'section':
        return this.sectionItem(element);
      case 'favorite':
        return this.items.favoriteItem(element);
      case 'bmGroup':
        return this.items.bmGroupItem(element);
      case 'bookmark':
        return this.items.bookmarkItem(element);
      case 'symbol':
        return this.items.symbolItem(element);
      case 'wsFolder': {
        const item = new vscode.TreeItem(element.folder.name, vscode.TreeItemCollapsibleState.Collapsed);
        item.id = `ws:${element.folder.uri.toString()}`;
        item.iconPath = new vscode.ThemeIcon('root-folder');
        return item;
      }
      case 'dir': {
        const item = new vscode.TreeItem(element.dir.name, vscode.TreeItemCollapsibleState.Collapsed);
        item.id = `dir:${element.folder.uri.toString()}:${element.dir.path}`;
        item.resourceUri = this.store.uriOf(element.folder, element.dir.path);
        item.iconPath = vscode.ThemeIcon.Folder;
        return item;
      }
      case 'file': {
        const empty = this.fileCounts.get(uriKey(element.uri)) === 0;
        const item = new vscode.TreeItem(
          basenamePosix(element.rel),
          empty ? vscode.TreeItemCollapsibleState.None : vscode.TreeItemCollapsibleState.Collapsed,
        );
        item.id = `file:${uriKey(element.uri)}`;
        item.resourceUri = element.uri;
        item.iconPath = vscode.ThemeIcon.File;
        item.tooltip = element.rel;
        item.contextValue = 'fbFile';
        if (empty) {
          item.description = vscode.l10n.t('no functions');
          item.command = { command: 'vscode.open', title: vscode.l10n.t('Open file'), arguments: [element.uri] };
        }
        return item;
      }
    }
  }

  private sectionItem(element: SectionNode): vscode.TreeItem {
    if (element.section === 'bookmarks') {
      const count = this.shownItems().length;
      const item = new vscode.TreeItem(vscode.l10n.t('Bookmarks'), vscode.TreeItemCollapsibleState.Expanded);
      item.id = 'section:bookmarks';
      item.iconPath = new vscode.ThemeIcon(this.searching ? 'search' : 'bookmark');
      if (this.searching) {
        item.description = vscode.l10n.t('{0} of {1} match', distinctCount(this.matchedItems()), count);
      } else if (count) {
        item.description = String(count);
      } else {
        const key = toggleBookmarkKey();
        item.description = vscode.l10n.t('{0} or ☆', key);
        item.tooltip = vscode.l10n.t('Press {0} in an editor, or click ☆ on a function to add a bookmark.', key);
      }
      item.contextValue = 'fbSection.bookmarks';
      return item;
    }
    if (element.section === 'project') {
      const hasFolders = (vscode.workspace.workspaceFolders ?? []).length > 0;
      if (hasFolders && !this.projectEmptyKnown) {
        void this.scheduleProjectEmptyCheck();
      }
      const none = this.projectEmpty || !hasFolders;
      const item = new vscode.TreeItem(
        vscode.l10n.t('Whole project'),
        none ? vscode.TreeItemCollapsibleState.None : vscode.TreeItemCollapsibleState.Collapsed,
      );
      if (none) {
        item.description = vscode.l10n.t('No matching files');
      }
      item.id = 'section:project';
      item.iconPath = new vscode.ThemeIcon('folder-library');
      item.contextValue = 'fbSection.project';
      return item;
    }
    const item = new vscode.TreeItem(
      this.fileLabel ? vscode.l10n.t('Current file: {0}', this.fileLabel) : vscode.l10n.t('Current file'),
      vscode.TreeItemCollapsibleState.Expanded,
    );
    item.id = 'section:currentFile';
    item.iconPath = new vscode.ThemeIcon('file-code');
    item.contextValue = 'fbSection.currentFile';
    if (!this.current) {
      item.description = vscode.l10n.t('No file open');
    } else if (this.currentNodes.length === 0) {
      item.description = vscode.l10n.t('No functions detected');
    } else if (this.current.source === 'languageServer') {
      item.description = vscode.l10n.t('from language server');
    }
    return item;
  }

}

function toComparableSymbolNodes(nodes: readonly SymbolNode[]): SymbolNodeLike[] {
  return nodes.map((n) => ({
    id: n.id,
    symbol: n.symbol,
    override: n.override
      ? {
          uriKey: uriKey(n.override.uri),
          label: n.override.label,
          nameLine: n.override.symbol.nameLine,
          nameStartCol: n.override.symbol.nameStartCol,
          nameEndCol: n.override.symbol.nameEndCol,
        }
      : undefined,
    children: toComparableSymbolNodes(n.children),
  }));
}

function syncSymbolNodes(existing: SymbolNode[], fresh: SymbolNode[]): void {
  for (let i = 0; i < existing.length; i++) {
    existing[i].symbol = fresh[i].symbol;
    existing[i].override = fresh[i].override;
    syncSymbolNodes(existing[i].children, fresh[i].children);
  }
}
