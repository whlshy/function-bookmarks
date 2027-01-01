import * as vscode from 'vscode';
import { isFolderReachable } from '../util/folderPresence';
import { editorForJump } from '../util/revealEditor';
import { findInnermost } from '../detection/engine';
import { DetectedSymbol } from '../detection/types';
import { SECTION } from '../config';
import {
  addBookmark,
  findMark,
  MarkKey,
  removeBookmarks,
  setAlias,
  setFavorite,
  setSymbolExtras,
  setTags,
  StoreData,
  SymbolMark,
  unfavoriteFiles,
  updateBookmark,
  withTag,
} from '../storage/marks';
import { BookmarkRemovalUndo, FolderRemoval } from './removalUndo';
import { cloneLineBookmark, cloneSymbolMark, removedFavorites, snapshotBookmarks } from './removalUndoModel';
import { noticeJoinedSet, pickTags } from './sets';
import { nextFreeNumber } from './decor';
import { BookmarkEntry, MarkStore } from '../storage/store';
import { FavoritesModel } from '../symbols/favorites';
import { SymbolService } from '../symbols/symbolService';
import { BookmarkItem, shownBookmarkItems } from './unified';
import { newLineBookmark, symbolAtNameLine } from '../core/resolve';
import { applyNoteTarget, NoteEditor, PersistedNoteTarget } from '../views/noteEditor';
import { BookmarkStatus, filterNavigationItems, LineBookmark, makeAnchor, neighbor, parseTags, suggestName } from './model';
import { lineBookmarkTitle, moveCandidates } from './sort';

export interface BookmarkNodeLike {
  type: 'bookmark';
  entry: BookmarkEntry;
}

export interface BookmarkLinkArg {
  uri: string;
  bookmark: string;
}

export function isBookmarkLinkArg(arg: unknown): arg is BookmarkLinkArg {
  const a = arg as Partial<BookmarkLinkArg> | undefined;
  return !!a && typeof a.uri === 'string' && typeof a.bookmark === 'string';
}

export interface OutOfSet {
  ids: string[];
  keys: MarkKey[];
  lines: Set<number>;
}

export function bookmarkTitle(b: LineBookmark): string {
  return lineBookmarkTitle(b);
}

export interface BookmarkJumpTarget {
  uri: vscode.Uri;
  line: number;
  file?: string;
  status?: BookmarkStatus;
}

export interface JumpOptions {
  silentMissing?: boolean;
  afterJump?: () => void;
}

export async function notifyMissingBookmarkFile(uri: vscode.Uri, file = vscode.workspace.asRelativePath(uri, false)): Promise<void> {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  const isReachable = !folder || (await isFolderReachable(folder));
  const message = isReachable
    ? vscode.l10n.t('The file of this bookmark no longer exists: {0}', file)
    : vscode.l10n.t("Can't reach the project folder. Bookmarks will be updated once it is available again.");
  vscode.window.setStatusBarMessage(`$(warning) ${message}`, 5000);
}

export async function ensureBookmarkFileExists(
  uri: vscode.Uri,
  file?: string,
  options?: Pick<JumpOptions, 'silentMissing'>,
): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    if (!options?.silentMissing) {
      await notifyMissingBookmarkFile(uri, file);
    }
    return false;
  }
}

export async function jumpToBookmark(target: BookmarkJumpTarget, options?: JumpOptions): Promise<boolean> {
  if (!(await ensureBookmarkFileExists(target.uri, target.file, options))) {
    return false;
  }
  await revealLine(target.uri, target.line);
  options?.afterJump?.();
  if (target.status === 'lost') {
    vscode.window.setStatusBarMessage(
      `$(warning) ${vscode.l10n.t('This bookmark needs checking: its original line was not found. Put the cursor on the correct line and run "Move Bookmark to Cursor" to fix it.')}`,
      5000,
    );
  }
  return true;
}

export async function revealLine(uri: vscode.Uri, line: number): Promise<vscode.TextEditor> {
  const editor = await editorForJump(uri);
  const target = Math.min(line, editor.document.lineCount - 1);
  const col = editor.document.lineAt(target).firstNonWhitespaceCharacterIndex;
  const pos = new vscode.Position(target, col);
  editor.selection = new vscode.Selection(pos, pos);
  editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  return editor;
}

export class BookmarkCommands {
  lastGoStatus: string | undefined;

  constructor(
    private readonly store: MarkStore,
    private readonly service: SymbolService,
    private readonly notes: NoteEditor,
    private readonly favorites: FavoritesModel,
    private readonly getSearchMatcher?: () => ((item: BookmarkItem) => boolean) | undefined,
    private readonly removalUndo?: BookmarkRemovalUndo,
  ) {}

  async symbolAtNameLine(doc: vscode.TextDocument, line: number): Promise<DetectedSymbol | undefined> {
    return symbolAtNameLine((await this.service.getSymbols(doc)).symbols, line);
  }

  async prepareBookmark(doc: vscode.TextDocument, rel: string, line: number, label?: string): Promise<LineBookmark> {
    return this.newBookmark(doc, rel, line, label);
  }

  notifyIfMineHidden(): void {
    this.noticeMineHidden();
  }

  private async newBookmark(doc: vscode.TextDocument, rel: string, line: number, label?: string): Promise<LineBookmark> {
    const symbols = (await this.service.getSymbols(doc)).symbols;
    return newLineBookmark(doc.getText().split(/\r?\n/), symbols, rel, line, label);
  }

  private locateEditor(target?: { uri: vscode.Uri }): { editor: vscode.TextEditor; folder: vscode.WorkspaceFolder; rel: string } | undefined {
    const editor = target
      ? vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === target.uri.toString()) ?? vscode.window.activeTextEditor
      : vscode.window.activeTextEditor;
    if (!editor) {
      return undefined;
    }
    const loc = this.store.locate(editor.document.uri);
    if (!loc) {
      void vscode.window.showWarningMessage(vscode.l10n.t('Only files inside a workspace folder can be bookmarked.'));
      return undefined;
    }
    return { editor, folder: loc.folder, rel: loc.rel };
  }

  async toggle(target?: { uri: vscode.Uri; line: number }): Promise<void> {
    const ctx = this.locateEditor(target);
    if (!ctx) {
      return;
    }
    const { editor, folder, rel } = ctx;
    if (this.store.isBroken(folder) && !(await this.store.ensureWritable(folder))) {
      this.store.showBrokenError(folder);
      return;
    }
    const joined = await this.joinSetAt(editor.document, target ? [target.line] : editor.selections.map((s) => s.active.line));
    const lines = (target ? [target.line] : [...new Set(editor.selections.map((s) => s.active.line))]).filter((l) => !joined.has(l));
    if (!lines.length) {
      return;
    }
    const existing = this.store.shownBookmarksFor(editor.document.uri);
    const toRemove = existing.filter((b) => lines.includes(b.line)).map((b) => b.id);
    const hiddenMine = this.hiddenMineAt(editor.document.uri, lines);
    let keptHidden = false;
    const toAdd: LineBookmark[] = [];
    const symbolKeys: { key: MarkKey; line: number }[] = [];
    for (const line of lines) {
      if (existing.some((b) => b.line === line)) {
        continue;
      }
      if (hiddenMine.some((b) => b.line === line)) {
        keptHidden = true;
        continue;
      }
      const sym = await this.symbolAtNameLine(editor.document, line);
      if (sym) {
        symbolKeys.push({ key: { file: rel, path: sym.path, kind: sym.kind }, line });
      } else {
        toAdd.push(await this.newBookmark(editor.document, rel, line));
      }
    }
    const numbers = autoNumbers(this.store, toAdd.length + symbolKeys.length);
    const favoritesShown = this.store.favoritesShown;
    const keptIds = hiddenMine.filter((b) => !existing.some((x) => x.line === b.line)).map((b) => b.id);
    let removedLineSnapshots: LineBookmark[] = [];
    let removedSymbolSnapshots: SymbolMark[] = [];
    const ok = await this.store.update(folder, (d) => {
      removedLineSnapshots = snapshotBookmarks(d, toRemove);
      removedSymbolSnapshots = [];
      let next = toAdd.reduce((acc, b) => addBookmark(acc, withNumber(b, numbers)), removeBookmarks(d, toRemove));
      next = this.tagIntoSet(next, keptIds, []);
      for (const { key, line } of symbolKeys) {
        const existingMark = findMark(next, key);
        const was = !!existingMark?.favorite;
        const on = !was || !favoritesShown;
        if (was && !on && existingMark) {
          removedSymbolSnapshots.push(cloneSymbolMark(existingMark));
        }
        next = setFavorite(next, key, on, line);
        if (was && on) {
          next = this.tagIntoSet(next, [], [key]);
        }
        const n = on && !was ? numbers.shift() : undefined;
        if (n) {
          next = setSymbolExtras(next, key, { number: n });
        }
      }
      return next;
    }, { joinSet: true });
    if (ok && (removedLineSnapshots.length || removedSymbolSnapshots.length)) {
      this.removalUndo?.record([{ folder, bookmarks: removedLineSnapshots, symbols: removedSymbolSnapshots }]);
    }
    if (toAdd.length || symbolKeys.length || keptHidden) {
      this.noticeMineHidden();
    }
  }

  async outOfSetAt(doc: vscode.TextDocument, lines: number[]): Promise<OutOfSet> {
    const found: OutOfSet = { ids: [], keys: [], lines: new Set() };
    const loc = this.store.locate(doc.uri);
    if (!this.store.activeSet || !loc) {
      return found;
    }
    const all = this.store.bookmarksFor(doc.uri);
    for (const line of new Set(lines)) {
      if (all.some((b) => b.line === line && this.store.isShown(loc.folder, b))) {
        continue;
      }
      const sym = await this.symbolAtNameLine(doc, line);
      const mark = sym && this.store.get(doc.uri, sym);
      if (mark && this.store.favoriteShown(mark)) {
        continue;
      }
      for (const b of all) {
        if (b.line === line && this.store.isPresent(loc.folder, b) && this.store.shownBySource(b) && !this.store.inActiveSet(b)) {
          found.ids.push(b.id);
          found.lines.add(line);
        }
      }
      if (sym && mark?.favorite && this.store.favoritesShown && !this.store.inActiveSet(mark)) {
        found.keys.push({ file: loc.rel, path: sym.path, kind: sym.kind });
        found.lines.add(line);
      }
    }
    return found;
  }

  tagIntoSet(d: StoreData, ids: string[], keys: MarkKey[]): StoreData {
    const set = this.store.activeSet;
    if (!set) {
      return d;
    }
    let next = ids.reduce((acc, id) => updateBookmark(acc, id, (b) => ({ ...b, tags: withTag(b.tags, set) })), d);
    for (const key of keys) {
      const mark = findMark(next, key);
      if (mark && !(mark.tags ?? []).includes(set)) {
        next = setTags(next, key, withTag(mark.tags, set));
      }
    }
    return next;
  }

  async joinSetAt(doc: vscode.TextDocument, lines: number[]): Promise<Set<number>> {
    const found = await this.outOfSetAt(doc, lines);
    const loc = this.store.locate(doc.uri);
    const set = this.store.activeSet;
    if (!found.lines.size || !loc || !set) {
      return new Set();
    }
    const ok = await this.store.update(loc.folder, (d) => this.tagIntoSet(d, found.ids, found.keys));
    if (!ok) {
      return new Set();
    }
    noticeJoinedSet(set);
    return found.lines;
  }

  mineHiddenNotices = 0;

  hiddenMineAt(uri: vscode.Uri, lines: number[]): LineBookmark[] {
    const loc = this.store.locate(uri);
    if (!loc || this.store.favoritesShown) {
      return [];
    }
    return this.store.bookmarksFor(uri).filter((b) => !b.source && lines.includes(b.line) && this.store.isPresent(loc.folder, b));
  }

  private noticeMineHidden(): void {
    if (this.store.favoritesShown) {
      return;
    }
    this.mineHiddenNotices++;
    const show = vscode.l10n.t('Show');
    void vscode.window
      .showInformationMessage(vscode.l10n.t('This bookmark belongs to "Mine", which is hidden by the source filter.'), show)
      .then((pick) => {
        if (pick === show) {
          this.store.showSources(['']);
        }
      });
  }

  async addLabeled(value?: string, target?: { uri: vscode.Uri; line: number }): Promise<void> {
    const ctx = this.locateEditor(target);
    if (!ctx) {
      return;
    }
    const { editor, folder, rel } = ctx;
    const line = target?.line ?? editor.selection.active.line;
    const doc = editor.document;
    const outside = await this.outOfSetAt(doc, [line]);
    const wordRange = doc.getWordRangeAtPosition(editor.selection.active);
    const sym = findInnermost((await this.service.getSymbols(doc)).symbols, line);
    const existing =
      this.store.shownBookmarksFor(doc.uri).find((b) => b.line === line) ??
      this.hiddenMineAt(doc.uri, [line])[0] ??
      this.store.bookmarksFor(doc.uri).find((b) => outside.ids.includes(b.id));
    const named = existing ? undefined : await this.symbolAtNameLine(doc, line);
    const namedKey: MarkKey | undefined = named ? { file: rel, path: named.path, kind: named.kind } : undefined;
    const suggestion =
      existing?.label ??
      (namedKey ? this.store.get(doc.uri, namedKey)?.alias ?? named!.name : undefined) ??
      suggestName({
        selection: editor.selection.isEmpty ? undefined : doc.getText(editor.selection),
        word: wordRange ? doc.getText(wordRange) : undefined,
        symbolName: sym?.name,
        lineText: doc.lineAt(line).text,
      });
    const label =
      value ??
      (await vscode.window.showInputBox({
        title: vscode.l10n.t('Bookmark name'),
        prompt: vscode.l10n.t('Line {0}', line + 1),
        value: suggestion,
        valueSelection: [0, suggestion.length],
      }));
    if (label === undefined) {
      return;
    }
    if (namedKey) {
      const wasOn = !!this.store.get(doc.uri, namedKey)?.favorite;
      const n = wasOn ? undefined : autoNumbers(this.store, 1)[0];
      const ok = await this.store.update(folder, (d) => {
        const next = this.tagIntoSet(setAlias(setFavorite(d, namedKey, true, line), namedKey, label, named!.name, line), [], [namedKey]);
        return n ? setSymbolExtras(next, namedKey, { number: n }) : next;
      }, { joinSet: true });
      if (ok && outside.keys.length && this.store.activeSet) {
        noticeJoinedSet(this.store.activeSet);
      }
      this.noticeMineHidden();
      return;
    }
    if (existing) {
      const ok = await this.store.update(folder, (d) => this.tagIntoSet(updateBookmark(d, existing.id, (b) => withLabel(b, label)), [existing.id], []));
      if (ok && outside.ids.includes(existing.id) && this.store.activeSet) {
        noticeJoinedSet(this.store.activeSet);
      }
      if (!this.store.shownBySource(existing)) {
        this.noticeMineHidden();
      }
      return;
    }
    const bm = withNumber(await this.newBookmark(doc, rel, line, label), autoNumbers(this.store, 1));
    await this.store.update(folder, (d) => addBookmark(d, bm), { joinSet: true });
    this.noticeMineHidden();
  }

  async ensureAtLine(
    target: { uri: vscode.Uri; line: number },
  ): Promise<{ kind: 'line'; entry: BookmarkEntry } | { kind: 'symbol'; uri: vscode.Uri; symbol: DetectedSymbol } | undefined> {
    const doc = await vscode.workspace.openTextDocument(target.uri);
    const loc = this.store.locate(doc.uri);
    if (!loc) {
      void vscode.window.showWarningMessage(vscode.l10n.t('Only files inside a workspace folder can be bookmarked.'));
      return undefined;
    }
    const line = target.line;
    if (line < 0 || line >= doc.lineCount) {
      return undefined;
    }
    if (this.store.isBroken(loc.folder) && !(await this.store.ensureWritable(loc.folder))) {
      this.store.showBrokenError(loc.folder);
      return undefined;
    }
    await this.joinSetAt(doc, [line]);
    const existingLine = this.store.shownBookmarksFor(doc.uri).find((b) => b.line === line);
    if (existingLine) {
      return { kind: 'line', entry: { folder: loc.folder, uri: doc.uri, bookmark: existingLine } };
    }
    const sym = await this.symbolAtNameLine(doc, line);
    const symKey: MarkKey | undefined = sym ? { file: loc.rel, path: sym.path, kind: sym.kind } : undefined;
    if (sym && symKey && this.store.favoritesShown && this.store.get(doc.uri, symKey)?.favorite) {
      return { kind: 'symbol', uri: doc.uri, symbol: sym };
    }
    if (this.hiddenMineAt(doc.uri, [line]).length > 0 || (symKey && !this.store.favoritesShown && this.store.get(doc.uri, symKey)?.favorite)) {
      this.noticeMineHidden();
      return undefined;
    }
    const numbers = autoNumbers(this.store, 1);
    if (sym && symKey) {
      const n = numbers[0];
      const ok = await this.store.update(loc.folder, (d) => {
        const next = setFavorite(d, symKey, true, line);
        return n ? setSymbolExtras(next, symKey, { number: n }) : next;
      }, { joinSet: true });
      if (!ok) {
        return undefined;
      }
      this.noticeMineHidden();
      return { kind: 'symbol', uri: doc.uri, symbol: sym };
    }
    const bm = withNumber(await this.newBookmark(doc, loc.rel, line), numbers);
    const ok = await this.store.update(loc.folder, (d) => addBookmark(d, bm), { joinSet: true });
    if (!ok) {
      return undefined;
    }
    this.noticeMineHidden();
    return { kind: 'line', entry: { folder: loc.folder, uri: doc.uri, bookmark: bm } };
  }

  entryOf(node?: unknown): BookmarkEntry | undefined {
    const n = node as BookmarkNodeLike | undefined;
    if (n?.type === 'bookmark') {
      const fresh = this.store.bookmarksFor(n.entry.uri, { includeHidden: true }).find((b) => b.id === n.entry.bookmark.id);
      return fresh ? { folder: n.entry.folder, uri: n.entry.uri, bookmark: fresh } : n.entry;
    }
    if (isBookmarkLinkArg(node)) {
      const uri = vscode.Uri.parse(node.uri);
      return this.store.allBookmarks().find((e) => e.bookmark.id === node.bookmark && e.uri.toString() === uri.toString())
        ?? this.store.allBookmarks().find((e) => e.bookmark.id === node.bookmark);
    }
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return undefined;
    }
    const line = editor.selection.active.line;
    const loc = this.store.locate(editor.document.uri);
    const bm = this.store.shownBookmarksFor(editor.document.uri).find((b) => b.line === line);
    return loc && bm ? { folder: loc.folder, uri: editor.document.uri, bookmark: bm } : undefined;
  }

  private noBookmark(): void {
    void vscode.window.showInformationMessage(vscode.l10n.t('There is no bookmark on this line.'));
  }

  async rename(node?: unknown, value?: string): Promise<void> {
    const e = this.entryOf(node);
    if (!e) {
      return this.noBookmark();
    }
    const current = e.bookmark.label ?? e.bookmark.anchor?.text ?? '';
    const label =
      value ??
      (await vscode.window.showInputBox({
        title: vscode.l10n.t('Bookmark name'),
        prompt: vscode.l10n.t('Leave empty to show the line content'),
        value: current,
        valueSelection: [0, current.length],
      }));
    if (label === undefined) {
      return;
    }
    await this.store.update(e.folder, (d) => updateBookmark(d, e.bookmark.id, (b) => withLabel(b, label)));
  }

  async editTags(node?: unknown, value?: string): Promise<void> {
    const e = this.entryOf(node);
    if (!e) {
      return this.noBookmark();
    }
    const tags =
      value !== undefined
        ? parseTags(value)
        : await pickTags(this.store, e.bookmark.tags ?? [], vscode.l10n.t('Tags: {0}', bookmarkTitle(e.bookmark)));
    if (tags === undefined) {
      return;
    }
    await this.store.update(e.folder, (d) =>
      updateBookmark(d, e.bookmark.id, (b) => {
        if (tags.length) {
          b.tags = tags;
        } else {
          delete b.tags;
        }
        return b;
      }),
    );
  }

  async moveToCursor(node?: unknown, targetLine?: number): Promise<void> {
    let e = node === undefined ? undefined : this.entryOf(node);
    const editor = vscode.window.activeTextEditor;
    if (!e && node === undefined && editor) {
      const list = this.store.shownBookmarksFor(editor.document.uri);
      const loc = this.store.locate(editor.document.uri);
      if (!loc || !list.length) {
        return this.noBookmark();
      }
      const sorted = [...list].sort((a, b) => Number(b.status === 'lost') - Number(a.status === 'lost') || a.line - b.line);
      const pick =
        sorted.length === 1 && sorted[0].status === 'lost'
          ? { b: sorted[0] }
          : await vscode.window.showQuickPick(
              sorted.map((b) => ({
                label: `${b.status === 'lost' ? '$(warning) ' : '$(bookmark) '}${bookmarkTitle(b)}`,
                description: String(b.line + 1),
                b,
              })),
              { title: vscode.l10n.t('Move which bookmark to line {0}?', editor.selection.active.line + 1) },
            );
      if (!pick) {
        return;
      }
      e = { folder: loc.folder, uri: editor.document.uri, bookmark: pick.b };
    }
    if (!e) {
      return this.noBookmark();
    }
    const entry = e;
    if (!editor || editor.document.uri.toString() !== entry.uri.toString()) {
      const ok = await jumpToBookmark({
        uri: entry.uri,
        line: entry.bookmark.line,
        file: entry.bookmark.file,
        status: entry.bookmark.status,
      });
      if (!ok) {
        return;
      }
      void vscode.window.showInformationMessage(
        vscode.l10n.t('Put the cursor on the correct line, then run "Move Bookmark to Cursor" again.'),
      );
      return;
    }
    await this.relocate(entry, editor.document, targetLine ?? editor.selection.active.line);
  }

  async moveHere(at: { uri: vscode.Uri; line: number }, bookmarkId?: string): Promise<void> {
    const none = () => void vscode.window.showInformationMessage(vscode.l10n.t('There are no bookmarks in this file to move here.'));
    const loc = this.store.locate(at.uri);
    if (!loc) {
      return none();
    }
    if (this.store.isBroken(loc.folder) && !(await this.store.ensureWritable(loc.folder))) {
      this.store.showBrokenError(loc.folder);
      return;
    }
    const doc = await vscode.workspace.openTextDocument(at.uri);
    if (!Number.isInteger(at.line) || at.line < 0 || at.line >= doc.lineCount) {
      return;
    }
    const shown = this.store.shownBookmarksFor(at.uri);
    const here = this.store.bookmarksFor(at.uri).filter((b) => b.line === at.line && this.store.isPresent(loc.folder, b));
    const lostHere = here.length === 1 && here[0].status === 'lost' ? shown.find((b) => b.id === here[0].id) : undefined;
    if (here.length && !lostHere) {
      void vscode.window.showWarningMessage(vscode.l10n.t('Line {0} already has a bookmark.', at.line + 1));
      return;
    }
    const candidates = lostHere ? [lostHere] : moveCandidates(shown, at.line);
    if (!candidates.length) {
      return none();
    }
    let bookmark: LineBookmark | undefined;
    if (bookmarkId !== undefined) {
      bookmark = candidates.find((b) => b.id === bookmarkId);
    } else {
      const pick = await vscode.window.showQuickPick(
        candidates.map((b) => ({
          label: `${b.status === 'lost' ? '$(warning) ' : '$(bookmark) '}${bookmarkTitle(b)}`,
          description: String(b.line + 1),
          b,
        })),
        { title: vscode.l10n.t('Move which bookmark to line {0}?', at.line + 1) },
      );
      bookmark = pick?.b;
    }
    if (!bookmark) {
      return;
    }
    await this.relocate({ folder: loc.folder, uri: at.uri, bookmark }, doc, at.line);
  }

  private async relocate(entry: BookmarkEntry, doc: vscode.TextDocument, line: number): Promise<void> {
    if (!Number.isInteger(line) || line < 0 || line >= doc.lineCount) {
      return;
    }
    if (line === entry.bookmark.line && entry.bookmark.status !== 'lost') {
      return;
    }
    const other = this.store
      .bookmarksFor(doc.uri)
      .find((b) => b.line === line && b.id !== entry.bookmark.id && this.store.isPresent(entry.folder, b));
    if (other) {
      void vscode.window.showWarningMessage(vscode.l10n.t('Line {0} already has a bookmark.', line + 1));
      return;
    }
    const symbols = (await this.service.getSymbols(doc)).symbols;
    const sym = findInnermost(symbols, line);
    const anchor = makeAnchor(doc.getText().split(/\r?\n/), line, sym?.path, sym?.startLine);
    let moved: LineBookmark | undefined;
    const ok = await this.store.update(entry.folder, (d) =>
      updateBookmark(d, entry.bookmark.id, (b) => {
        b.line = line;
        b.anchor = anchor;
        delete b.status;
        moved = b;
        return b;
      }),
    );
    if (ok) {
      vscode.window.setStatusBarMessage(
        `$(bookmark) ${vscode.l10n.t('Moved the bookmark to line {0}: {1}', line + 1, bookmarkTitle(moved ?? entry.bookmark))}`,
        3000,
      );
    }
  }

  async remove(node?: unknown): Promise<void> {
    const e = this.entryOf(node);
    if (!e) {
      return this.noBookmark();
    }
    const snapshot = cloneLineBookmark(e.bookmark);
    const ok = await this.store.update(e.folder, (d) => removeBookmarks(d, [e.bookmark.id]));
    if (ok) {
      this.removalUndo?.record([{ folder: e.folder, bookmarks: [snapshot], symbols: [] }]);
    }
  }

  private async confirm(message: string, confirmed?: boolean): Promise<boolean> {
    if (confirmed !== undefined) {
      return confirmed;
    }
    const yes = vscode.l10n.t('Clear');
    return (await vscode.window.showWarningMessage(message, { modal: true }, yes)) === yes;
  }

  async clearFile(uri?: vscode.Uri, confirmed?: boolean): Promise<void> {
    const target = uri ?? vscode.window.activeTextEditor?.document.uri;
    if (!target) {
      return;
    }
    const loc = this.store.locate(target);
    if (!loc) {
      return;
    }
    const shown = this.store.shownBookmarksFor(target);
    const favs = this.store.allFavorites().filter((f) => f.folder === loc.folder && f.mark.file === loc.rel && this.store.favoriteShown(f.mark));
    const count = shown.length + favs.length;
    if (count === 0) {
      return;
    }
    if (!(await this.confirm(vscode.l10n.t('Clear {0} bookmark(s) in {1}?', count, loc.rel), confirmed))) {
      return;
    }
    const ids = shown.map((b) => b.id);
    let removedBookmarks: LineBookmark[] = [];
    let removedSymbols: SymbolMark[] = [];
    const ok = await this.store.update(loc.folder, (d) => {
      removedBookmarks = snapshotBookmarks(d, ids);
      const next = removeBookmarks(d, ids);
      const after = favs.length ? unfavoriteFiles(next, loc.rel, (m) => this.store.favoriteShown(m)) : next;
      removedSymbols = removedFavorites(next, after);
      return after;
    });
    if (ok) {
      this.removalUndo?.record([{ folder: loc.folder, bookmarks: removedBookmarks, symbols: removedSymbols }]);
    }
  }

  async clearAll(confirmed?: boolean): Promise<void> {
    const all = this.store.shownBookmarks();
    const favs = this.store.allFavorites().filter((f) => this.store.favoriteShown(f.mark));
    const count = all.length + favs.length;
    if (count === 0) {
      return;
    }
    if (!(await this.confirm(vscode.l10n.t('Clear all {0} bookmark(s)? Display names and notes of functions are kept.', count), confirmed))) {
      return;
    }
    const removed: FolderRemoval[] = [];
    for (const folder of new Set([...all.map((e) => e.folder), ...favs.map((f) => f.folder)])) {
      const ids = all.filter((e) => e.folder === folder).map((e) => e.bookmark.id);
      const hasFavs = favs.some((f) => f.folder === folder);
      let bookmarks: LineBookmark[] = [];
      let symbols: SymbolMark[] = [];
      const ok = await this.store.update(folder, (d) => {
        bookmarks = snapshotBookmarks(d, ids);
        const next = removeBookmarks(d, ids);
        const after = hasFavs ? unfavoriteFiles(next, undefined, (m) => this.store.favoriteShown(m)) : next;
        symbols = removedFavorites(next, after);
        return after;
      });
      if (ok) {
        removed.push({ folder, bookmarks, symbols });
      }
    }
    if (removed.length) {
      this.removalUndo?.record(removed);
    }
  }

  async openBookmark(arg?: unknown): Promise<boolean> {
    if (!arg) {
      return false;
    }
    const e = this.entryOf(arg);
    if (!e) {
      return false;
    }
    return jumpToBookmark({
      uri: e.uri,
      line: e.bookmark.line,
      file: e.bookmark.file,
      status: e.bookmark.status,
    });
  }

  async go(direction: 1 | -1): Promise<{ uri: vscode.Uri; line: number } | undefined> {
    this.lastGoStatus = undefined;
    const cfg = vscode.workspace.getConfiguration(SECTION);
    const scope = cfg.get<string>('bookmarks.navigationScope', 'all') === 'currentFile' ? 'currentFile' : 'all';
    const wrap = cfg.get<boolean>('bookmarks.navigationWrap', true);

    const folders = vscode.workspace.workspaceFolders ?? [];
    const keyOf = (folder: vscode.WorkspaceFolder, file: string) => `${String(folders.indexOf(folder)).padStart(3, '0')}/${file}`;
    const editor = vscode.window.activeTextEditor;
    const loc = editor ? this.store.locate(editor.document.uri) : undefined;
    const current = loc ? keyOf(loc.folder, loc.rel) : undefined;
    const currentFileOnly = scope === 'currentFile' && editor !== undefined;

    const { items: matched, searchActive, emptyReason } = filterNavigationItems(shownBookmarkItems(this.store, this.favorites), {
      fileKey: (i) => keyOf(i.folder, i.file),
      currentFile: current,
      currentFileOnly,
      searchMatch: this.getSearchMatcher?.(),
    });

    if (matched.length === 0) {
      const msg =
        emptyReason === 'noMatch'
          ? vscode.l10n.t('No bookmarks match the search.')
          : emptyReason === 'noBookmarksInFile'
            ? vscode.l10n.t('No bookmarks in this file.')
            : vscode.l10n.t('No bookmarks yet.');
      this.lastGoStatus = msg;
      vscode.window.setStatusBarMessage(msg, 3000);
      return undefined;
    }

    const items = matched.map((i) => ({
      file: keyOf(i.folder, i.file),
      line: i.line,
      rel: i.file,
      status: i.kind === 'line' ? i.entry.bookmark.status : undefined,
      entry: { uri: i.uri, line: i.line },
    }));
    const searchHint = searchActive ? vscode.l10n.t('Jumping within search results ({0})', items.length) : undefined;

    let pool = items;
    let fromFile = current;
    let fromLine = editor?.selection.active.line ?? 0;
    let firstMissing: { uri: vscode.Uri; rel: string } | undefined;
    for (
      let target = neighbor(pool, fromFile, fromLine, direction, wrap);
      target;
      target = neighbor(pool, fromFile, fromLine, direction, wrap)
    ) {
      const ok = await jumpToBookmark(
        { uri: target.entry.uri, line: target.entry.line, file: target.rel, status: target.status },
        {
          silentMissing: true,
          afterJump:
            searchHint && target.status !== 'lost'
              ? () => {
                  this.lastGoStatus = searchHint;
                  vscode.window.setStatusBarMessage(`$(search) ${searchHint}`, 3000);
                }
              : undefined,
        },
      );
      if (ok) {
        return target.entry;
      }
      firstMissing ??= { uri: target.entry.uri, rel: target.rel };
      const skipped = target.entry.uri.toString();
      pool = pool.filter((i) => i.entry.uri.toString() !== skipped);
      fromFile = target.file;
      fromLine = target.line;
    }
    if (!wrap && pool.length > 0) {
      const msg = direction === 1 ? vscode.l10n.t('Already at the last bookmark.') : vscode.l10n.t('Already at the first bookmark.');
      this.lastGoStatus = msg;
      vscode.window.setStatusBarMessage(msg, 3000);
      return undefined;
    }
    if (firstMissing !== undefined) {
      await notifyMissingBookmarkFile(firstMissing.uri, firstMissing.rel);
    }
    return undefined;
  }

  async editNote(node?: unknown, value?: string): Promise<void> {
    const e = this.entryOf(node);
    if (!e) {
      return this.noBookmark();
    }
    const title = bookmarkTitle(e.bookmark);
    const persisted: PersistedNoteTarget = {
      kind: 'bookmark',
      folder: e.folder.uri.toString(),
      file: e.bookmark.file,
      bookmarkId: e.bookmark.id,
      title,
    };
    const apply = (text: string) => applyNoteTarget(this.store, persisted, text);
    if (value !== undefined) {
      await apply(value);
      return;
    }
    await this.notes.open({
      id: `${e.folder.uri.toString()}|bookmark|${e.bookmark.id}`,
      title,
      subject: `${e.bookmark.file}:${e.bookmark.line + 1}`,
      current: e.bookmark.note,
      persisted,
      apply,
    });
  }

  async previewNote(node?: unknown): Promise<void> {
    const e = this.entryOf(node);
    if (!e?.bookmark.note) {
      void vscode.window.showInformationMessage(vscode.l10n.t('This bookmark has no note.'));
      return;
    }
    const b = e.bookmark;
    const subtitle = `${vscode.workspace.asRelativePath(e.uri, false)}:${b.line + 1}${b.tags?.length ? ` · ${b.tags.map((t) => `#${t}`).join(' ')}` : ''}`;
    await this.notes.preview(bookmarkTitle(b), subtitle, b.note ?? '');
  }
}

export function autoNumbers(store: MarkStore, count: number): number[] {
  if (!count || !vscode.workspace.getConfiguration(SECTION).get<boolean>('bookmarks.autoNumber', false)) {
    return [];
  }
  const used = new Set(store.numbered().keys());
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const n = nextFreeNumber(used);
    if (!n) {
      break;
    }
    used.add(n);
    out.push(n);
  }
  return out;
}

function withNumber(b: LineBookmark, numbers: number[]): LineBookmark {
  const n = numbers.shift();
  return n ? { ...b, number: n } : b;
}

function withLabel(b: LineBookmark, label: string): LineBookmark {
  const v = label.trim();
  if (v && v !== b.anchor?.text) {
    b.label = v;
  } else {
    delete b.label;
  }
  return b;
}
