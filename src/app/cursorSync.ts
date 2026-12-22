import * as vscode from 'vscode';
import { readSettings, SECTION } from '../config';
import { findInnermost } from '../detection/engine';
import { DetectedSymbol, RuleError } from '../detection/types';
import { BookmarkEntry } from '../storage/store';
import { chooseCursorBookmarkTarget, chooseFollowSection, FollowSection } from '../util/followCursor';
import { sameUri } from '../util/uris';
import { BookmarkNode, FavoriteNode, SymbolNode, TreeNode } from '../views/tree';
import { Services, setContext } from './services';

export type CursorBookmark = { kind: 'line'; entry: BookmarkEntry } | { kind: 'symbol'; node: SymbolNode };

type CursorServices = Pick<Services, 'store' | 'service' | 'favorites' | 'provider' | 'treeView' | 'bookmarks' | 'notes' | 'gutter'>;

const AFFECTS_SYMBOLS = [SECTION, 'files.encoding', 'files.autoGuessEncoding'];
const REFRESH_DELAY_MS = 300;
const FOLLOW_DELAY_MS = 150;

export class CursorSync implements vscode.Disposable {
  private lastRevealed: string | undefined;
  private lastSelected: TreeNode | undefined;
  private hasBookmark: boolean | undefined;
  private contextSeq = 0;
  private refreshTimer: NodeJS.Timeout | undefined;
  private followTimer: NodeJS.Timeout | undefined;
  private readonly reportedErrors = new Set<string>();

  constructor(private readonly s: CursorServices) {}

  dispose(): void {
    clearTimeout(this.refreshTimer);
    clearTimeout(this.followTimer);
  }

  forgetRevealed(): void {
    this.lastRevealed = undefined;
  }

  forgetReportedErrors(): void {
    this.reportedErrors.clear();
  }

  async refreshNow(): Promise<void> {
    const { provider } = this.s;
    const hasContent = await provider.refresh(vscode.window.activeTextEditor);
    if (provider.currentFile) {
      this.reportErrors(provider.currentFile.errors);
    }
    void this.updateContext();
    if (hasContent || this.section() === 'bookmarks') {
      this.follow();
    }
  }

  scheduleRefresh(delay = REFRESH_DELAY_MS): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.refreshNow(), delay);
  }

  async bookmarkAtCursor(): Promise<CursorBookmark | undefined> {
    const { store, bookmarks, notes, provider } = this.s;
    const editor = vscode.window.activeTextEditor;
    if (!editor || notes.isNoteDocument(editor.document.uri)) {
      return undefined;
    }
    const entry = bookmarks.entryOf(undefined);
    if (entry) {
      return { kind: 'line', entry };
    }
    if (!store.favoritesShown || !store.locate(editor.document.uri)) {
      return undefined;
    }
    const symbol = await this.bookmarkedSymbolAt(editor);
    return symbol && { kind: 'symbol', node: provider.currentSymbolNode(editor.document.uri, symbol) };
  }

  private async bookmarkedSymbolAt(editor: vscode.TextEditor): Promise<DetectedSymbol | undefined> {
    const { store, service } = this.s;
    const file = await service.getSymbols(editor.document);
    const symbol = findInnermost(file.symbols, editor.selection.active.line);
    return symbol && symbol.kind !== 'reference' && store.favoriteShown(store.get(editor.document.uri, symbol)) ? symbol : undefined;
  }

  async updateContext(): Promise<boolean> {
    const { store, bookmarks, notes } = this.s;
    const seq = ++this.contextSeq;
    let has = false;
    const editor = vscode.window.activeTextEditor;
    if (editor && !notes.isNoteDocument(editor.document.uri) && store.locate(editor.document.uri)) {
      has = !!bookmarks.entryOf(undefined) || (store.favoritesShown && store.hasFavoritesIn(editor.document.uri) && !!(await this.bookmarkedSymbolAt(editor)));
    }
    if (seq !== this.contextSeq) {
      return this.hasBookmark ?? false;
    }
    if (has !== this.hasBookmark) {
      this.hasBookmark = has;
      await setContext('cursorHasBookmark', has);
    }
    return has;
  }

  private section(): FollowSection {
    const { provider } = this.s;
    return chooseFollowSection(provider.filterMode, provider.isExpanded(provider.sections.currentFile));
  }

  follow(): SymbolNode | BookmarkNode | FavoriteNode | undefined {
    const editor = vscode.window.activeTextEditor;
    if (!editor || this.s.notes.isNoteDocument(editor.document.uri) || !this.s.treeView.visible || !readSettings(editor.document.uri).followCursor) {
      return undefined;
    }
    return this.section() === 'currentFile' ? this.followFunction(editor) : this.followBookmark(editor);
  }

  private followFunction(editor: vscode.TextEditor): SymbolNode | undefined {
    const { provider } = this.s;
    const { uri } = editor.document;
    const line = editor.selection.active.line;
    if (!provider.currentFile || !sameUri(uri, provider.currentFile.uri)) {
      return undefined;
    }
    const node = provider.nodeAt(line);
    if (!node || node.id === this.lastRevealed || this.selectionPointsTo(uri, node.symbol.path, line) || this.hasCollapsedAncestor(node)) {
      return undefined;
    }
    this.reveal(node, node.id);
    return node;
  }

  private followBookmark(editor: vscode.TextEditor): BookmarkNode | FavoriteNode | undefined {
    const { provider, store, bookmarks } = this.s;
    if (provider.isExpanded(provider.sections.bookmarks) === false) {
      return undefined;
    }
    const { uri } = editor.document;
    const target = chooseCursorBookmarkTarget({
      lineBookmarkId: bookmarks.entryOf(undefined)?.bookmark.id,
      symbols: provider.currentFile && sameUri(uri, provider.currentFile.uri) ? provider.currentFile.symbols : [],
      line: editor.selection.active.line,
      favoritesShown: store.favoritesShown,
      isFavorite: (sym) => store.favoriteShown(store.get(uri, sym)),
    });
    const node = target && provider.bookmarkNodeFor(uri, target.kind === 'line' ? target : { kind: 'symbol', path: target.symbol.path, kindName: target.symbol.kind });
    const id = node && provider.nodeId(node);
    if (!node || !id || id === this.lastRevealed || this.bookmarkSelectionPointsTo(node) || this.hasCollapsedAncestor(node)) {
      return undefined;
    }
    this.reveal(node, id);
    return node;
  }

  private reveal(node: TreeNode, id: string): void {
    this.lastRevealed = id;
    void this.s.treeView.reveal(node, { select: true, focus: false, expand: false }).then(undefined, () => undefined);
  }

  private get selected(): TreeNode | undefined {
    return this.s.treeView.selection[0] ?? this.lastSelected;
  }

  private selectionPointsTo(uri: vscode.Uri, path: string, line: number): boolean {
    const sel = this.selected;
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
  }

  private bookmarkSelectionPointsTo(node: BookmarkNode | FavoriteNode): boolean {
    const sel = this.selected;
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
  }

  private hasCollapsedAncestor(node: TreeNode): boolean {
    const { provider } = this.s;
    for (let p = provider.getParent(node); p; p = provider.getParent(p)) {
      if (provider.isExpanded(p) === false) {
        return true;
      }
    }
    return false;
  }

  private reportErrors(errors: RuleError[]): void {
    for (const e of errors) {
      const key = `${e.ruleId}:${e.message}`;
      if (this.reportedErrors.has(key)) {
        continue;
      }
      this.reportedErrors.add(key);
      const open = vscode.l10n.t('Open Settings');
      void vscode.window
        .showWarningMessage(vscode.l10n.t('Detection rule "{0}" is invalid: {1}', e.ruleId, e.message), open)
        .then((pick) => {
          if (pick === open) {
            void vscode.commands.executeCommand('workbench.action.openSettings', `${SECTION}.detection.rules`);
          }
        });
    }
  }

  register(): vscode.Disposable[] {
    const { store, service, favorites, provider, gutter, treeView } = this.s;
    return [
      store.onDidChange(() => void this.updateContext()),
      favorites.onDidChange(() => void this.updateContext()),
      vscode.window.onDidChangeActiveTextEditor(() => {
        this.forgetRevealed();
        void this.updateContext();
        this.scheduleRefresh(0);
      }),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document === vscode.window.activeTextEditor?.document && e.contentChanges.length) {
          this.scheduleRefresh();
        }
      }),
      vscode.workspace.onDidCloseTextDocument((d) => {
        if (provider.currentFile && provider.currentFile.uri.toString() === d.uri.toString()) {
          this.scheduleRefresh(0);
        }
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (AFFECTS_SYMBOLS.some((name) => e.affectsConfiguration(name))) {
          service.invalidate();
          favorites.schedule(0);
          gutter.schedule(0);
          this.scheduleRefresh(0);
        }
      }),
      vscode.window.onDidChangeTextEditorSelection((e) => {
        if (e.textEditor === vscode.window.activeTextEditor) {
          void this.updateContext();
          clearTimeout(this.followTimer);
          this.followTimer = setTimeout(() => this.follow(), FOLLOW_DELAY_MS);
        }
      }),
      treeView.onDidChangeSelection((e) => {
        const sel = e.selection[0];
        if (sel) {
          this.lastSelected = sel;
          if (provider.nodeId(sel) !== this.lastRevealed) {
            this.forgetRevealed();
          }
        }
      }),
      treeView.onDidExpandElement((e) => provider.setExpanded(e.element, true)),
      treeView.onDidCollapseElement((e) => provider.setExpanded(e.element, false)),
      treeView.onDidChangeVisibility((e) => {
        if (e.visible) {
          this.forgetRevealed();
          this.scheduleRefresh(0);
        }
      }),
      this,
    ];
  }
}
