import * as vscode from 'vscode';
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
import { NoteEditor } from '../views/noteEditor';
import { BookmarkStatus, filterNavigationItems, LineBookmark, makeAnchor, neighbor, parseTags, suggestName } from './model';
import { lineBookmarkTitle, moveCandidates } from './sort';

/** 樹狀檢視的書籤節點（避免與 views/tree 互相引用，只描述需要的欄位）。 */
export interface BookmarkNodeLike {
  type: 'bookmark';
  entry: BookmarkEntry;
}

/** 提示中「在預覽中開啟」連結與側邊欄點擊書籤帶的參數。 */
export interface BookmarkLinkArg {
  uri: string;
  bookmark: string;
}

export function isBookmarkLinkArg(arg: unknown): arg is BookmarkLinkArg {
  const a = arg as Partial<BookmarkLinkArg> | undefined;
  return !!a && typeof a.uri === 'string' && typeof a.bookmark === 'string';
}

/** 不在目前書籤組裡的書籤（見 BookmarkCommands.outOfSetAt）。 */
export interface OutOfSet {
  ids: string[];
  keys: MarkKey[];
  lines: Set<number>;
}

export function bookmarkTitle(b: LineBookmark): string {
  return lineBookmarkTitle(b);
}

/** 共用跳轉的目標描述（行號書籤或一般位置）。 */
export interface BookmarkJumpTarget {
  uri: vscode.Uri;
  line: number;
  /** 提示中顯示的相對路徑；省略時由 workspace.asRelativePath 推算。 */
  file?: string;
  /** 行號書籤狀態；為 'lost' 時跳轉後於狀態列提示需確認。 */
  status?: BookmarkStatus;
}

export interface JumpOptions {
  /** 檔案不存在時不顯示狀態列提示（供導覽／連續跳轉跳過不存在檔案時改由外層統一提示一次）。 */
  silentMissing?: boolean;
  /** 成功跳到目標行之後、顯示「需確認」狀態列提示之前執行。 */
  afterJump?: () => void;
}

/** 在狀態列提示書籤檔案已不存在（顯示 5 秒）。 */
export function notifyMissingBookmarkFile(rel: string): void {
  vscode.window.setStatusBarMessage(
    `$(warning) ${vscode.l10n.t('The file of this bookmark no longer exists: {0}', rel)}`,
    5000,
  );
}

/** 確認磁碟上仍有該檔案：剛關閉的分頁 VS Code 仍保有內容，直接開啟會冒出「已刪除」空分頁。 */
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
      const rel = file ?? vscode.workspace.asRelativePath(uri, false);
      notifyMissingBookmarkFile(rel);
    }
    return false;
  }
}

/**
 * 共用的書籤跳轉函式：先確認檔案仍存在於磁碟，再開到該行；
 * 若行號書籤標記為「需確認（lost）」，在狀態列短暫提示 5 秒引導修正。
 */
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
  /** 給測試用：最近一次上下跳轉（go）由本指令顯示的狀態列文字；跳到需確認書籤由 jumpToBookmark 提示時為 undefined。 */
  lastGoStatus: string | undefined;

  constructor(
    private readonly store: MarkStore,
    private readonly service: SymbolService,
    private readonly notes: NoteEditor,
    private readonly favorites: FavoritesModel,
    private readonly getSearchMatcher?: () => ((item: BookmarkItem) => boolean) | undefined,
    private readonly removalUndo?: BookmarkRemovalUndo,
  ) {}

  /** 名稱剛好在這一行的符號（函式、類別、block…），有的話 Alt+Shift+B B 建立函式書籤。 */
  async symbolAtNameLine(doc: vscode.TextDocument, line: number): Promise<DetectedSymbol | undefined> {
    return symbolAtNameLine((await this.service.getSymbols(doc)).symbols, line);
  }

  /** 準備一筆新的行號書籤（含 anchor 與所在函式），尚未寫入 store。 */
  async prepareBookmark(doc: vscode.TextDocument, rel: string, line: number, label?: string): Promise<LineBookmark> {
    return this.newBookmark(doc, rel, line, label);
  }

  /** 若「我的」目前被來源篩選隱藏，跳出提示讓使用者可一鍵顯示。 */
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

  /**
   * 切換書籤；多游標時每一行各自切換。
   * - 這一行已有行號書籤：移除
   * - 游標在函式、類別、block 等名稱那一行：切換函式書籤
   * - 其他行：新增行號書籤
   * `target` 來自行號右鍵選單（指定檔案與行）。
   */
  async toggle(target?: { uri: vscode.Uri; line: number }): Promise<void> {
    const ctx = this.locateEditor(target);
    if (!ctx) {
      return;
    }
    const { editor, folder, rel } = ctx;
    if (this.store.isBroken(folder) && !(await this.store.ensureWritable(folder))) {
      // 書籤檔仍無法寫入：只跳一次錯誤並停止，避免後續 joinSetAt／update 重複跳錯
      this.store.showBrokenError(folder);
      return;
    }
    // 選了書籤組、這一行已有不在組裡的書籤：加進這組（不重複新增、也不拿掉）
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
        // 這一行已有自己的書籤，只是被篩選隱藏：不重複新增，提示即可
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
    // 「我的」被來源篩選隱藏時，看不到的函式書籤不拿掉（看不到就不會想取消）
    const favoritesShown = this.store.favoritesShown;
    // 選了書籤組：保留下來的隱藏書籤也加進組，之後按「顯示」才看得到
    const keptIds = hiddenMine.filter((b) => !existing.some((x) => x.line === b.line)).map((b) => b.id);
    let removedLineSnapshots: LineBookmark[] = [];
    let removedSymbolSnapshots: SymbolMark[] = [];
    const ok = await this.store.update(folder, (d) => {
      // 在寫入當下取快照：前面等待偵測函式的期間書籤可能被移動過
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

  /**
   * 選了書籤組時，這幾行已有、但不在這組的書籤（行號書籤，或名稱在這一行的函式書籤）。只查不改。
   * 這一行已經有看得到的書籤（在組裡）時略過，操作應該作用在看得到的那個。
   */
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

  /** 在同一次 store.update 裡把這些書籤加上目前的組名。 */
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

  /** 選了書籤組時：這幾行已有、但不在這組的書籤直接加進這組（立即生效的操作用，例如切換書籤）。回傳有加進來的行。 */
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

  /** 給測試用：跳出「『我的』被隱藏」提示的次數。 */
  mineHiddenNotices = 0;

  /**
   * 「我的」被來源篩選隱藏時，這幾行看不到的自己的行號書籤（在目前分支上）。
   * 切換、命名時當成這一行已有書籤，不重複新增、也不拿掉看不到的書籤。
   */
  hiddenMineAt(uri: vscode.Uri, lines: number[]): LineBookmark[] {
    const loc = this.store.locate(uri);
    if (!loc || this.store.favoritesShown) {
      return [];
    }
    return this.store.bookmarksFor(uri).filter((b) => !b.source && lines.includes(b.line) && this.store.isPresent(loc.folder, b));
  }

  /**
   * 新增或修改了自己的書籤，但「我的」被來源篩選隱藏（畫面上看不到）：提示並提供「顯示」，
   * 不自動改使用者的篩選。
   */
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

  /** 新增有名稱的書籤（游標所在行已有書籤時改它的名稱）；名稱依選取、單字、函式、該行內容建議。 */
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
      // 函式名稱那一行：建立函式書籤，名稱即自訂顯示名稱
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

  /**
   * 確保指定行有可編輯的書籤（供行號右鍵「編輯備註」使用）：
   * 1. 先找這一行畫面上看得到的書籤：行號書籤優先，其次是名稱在這一行的函式書籤（與行號右鍵其他四個指令一致）。
   * 2. 這一行沒有看得到的書籤時：若「我的」被來源篩選隱藏且這一行已有自己的書籤，不重複新增也不誤改，只提示可以顯示。
   * 3. 否則依 Alt+Shift+B B 規則先建立書籤（函式名稱那一行建函式書籤，其他行建行號書籤，並套用 autoNumber）。
   */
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
      // 書籤檔仍無法寫入：只跳一次錯誤並停止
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
    // 「我的」被來源篩選隱藏且這一行已有自己的書籤：看不到的書籤不算也不誤改，只提示可以顯示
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

  /** 從樹狀節點，或（沒有節點時）從游標所在行取得書籤。 */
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

  /**
   * 把書籤移到游標所在的行（找不到位置、需確認的書籤用來手動放回正確位置）。
   * 書籤的檔案不在目前的編輯器時，先開到書籤附近，請使用者把游標放到正確的行再執行一次。
   */
  async moveToCursor(node?: unknown, targetLine?: number): Promise<void> {
    let e = node === undefined ? undefined : this.entryOf(node);
    const editor = vscode.window.activeTextEditor;
    if (!e && node === undefined && editor) {
      // 從命令選擇區執行：在目前檔案的書籤中挑一個（需確認的排前面）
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

  /**
   * 行號區右鍵「把書籤移到這一行…」：列出這個檔案看得到的行號書籤（需確認的排最前面，其次離這一行近的），
   * 選了就移過來，名稱、備註、標籤、號碼、顏色都保留。`bookmarkId` 給測試與程式呼叫直接指定要移的書籤。
   */
  async moveHere(at: { uri: vscode.Uri; line: number }, bookmarkId?: string): Promise<void> {
    const none = () => void vscode.window.showInformationMessage(vscode.l10n.t('There are no bookmarks in this file to move here.'));
    const loc = this.store.locate(at.uri);
    if (!loc) {
      return none();
    }
    if (this.store.isBroken(loc.folder) && !(await this.store.ensureWritable(loc.folder))) {
      // 書籤檔仍無法寫入：先跳一次錯誤，不要讓使用者挑完才知道
      this.store.showBrokenError(loc.folder);
      return;
    }
    const doc = await vscode.workspace.openTextDocument(at.uri);
    if (!Number.isInteger(at.line) || at.line < 0 || at.line >= doc.lineCount) {
      return;
    }
    const shown = this.store.shownBookmarksFor(at.uri);
    // 這一行已經被書籤佔住（包括被篩選或書籤組藏起來的）：先說明，不用等選完才告訴使用者。
    // 唯一的例外是看得到的「需確認」書籤：它可以就地放回，這時清單只列它。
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

  /** 把書籤移到檔案裡的某一行並重新記住那一行的內容（需確認的書籤因此恢復正常），完成後在狀態列說明。 */
  private async relocate(entry: BookmarkEntry, doc: vscode.TextDocument, line: number): Promise<void> {
    // 挑選清單開著時檔案可能被改短（外部改檔、格式化、AI）：超出範圍就不移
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
      // 沒取名的書籤以那一行的內容當標題，要用移動後的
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

  /** 清除目前檔案的所有書籤（會先確認）。 */
  async clearFile(uri?: vscode.Uri, confirmed?: boolean): Promise<void> {
    const target = uri ?? vscode.window.activeTextEditor?.document.uri;
    if (!target) {
      return;
    }
    const loc = this.store.locate(target);
    if (!loc) {
      return;
    }
    // 只清除畫面上看得到的：只屬於別的分支、不在此分支、被來源篩選隱藏的書籤保留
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
    // 在寫入當下取快照：確認對話框開著時書籤可能被移動、函式書籤可能有增減，快照要跟實際移除的一致
    let removedBookmarks: LineBookmark[] = [];
    let removedSymbols: SymbolMark[] = [];
    const ok = await this.store.update(loc.folder, (d) => {
      removedBookmarks = snapshotBookmarks(d, ids);
      const next = removeBookmarks(d, ids);
      // 與上面計數用的 favoriteShown 一致：看不到的函式書籤不取消
      const after = favs.length ? unfavoriteFiles(next, loc.rel, (m) => this.store.favoriteShown(m)) : next;
      removedSymbols = removedFavorites(next, after);
      return after;
    });
    if (ok) {
      this.removalUndo?.record([{ folder: loc.folder, bookmarks: removedBookmarks, symbols: removedSymbols }]);
    }
  }

  /** 清除所有書籤（函式書籤＋行號書籤，會先確認）；函式的自訂名稱與備註保留。只清除畫面上看得到的書籤。 */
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
      // 在寫入當下取快照（同 clearFile）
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

  /** 開啟指定的行號書籤（供側邊欄點擊與搜尋列按 Enter 呼叫）；檔案不存在時不開分頁並回傳 false。 */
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

  /** 跳到下一個（1）或上一個（-1）書籤（含函式書籤與行號書籤），依設定與側邊欄搜尋決定範圍與是否頭尾循環。 */
  async go(direction: 1 | -1): Promise<{ uri: vscode.Uri; line: number } | undefined> {
    this.lastGoStatus = undefined;
    // 多資料夾工作區以視窗／工作區層級設定為準（與 autoNumber、showLabelAtLineEnd 一致，跨資料夾導覽行為統一）
    const cfg = vscode.workspace.getConfiguration(SECTION);
    const scope = cfg.get<string>('bookmarks.navigationScope', 'all') === 'currentFile' ? 'currentFile' : 'all';
    const wrap = cfg.get<boolean>('bookmarks.navigationWrap', true);

    const folders = vscode.workspace.workspaceFolders ?? [];
    const keyOf = (folder: vscode.WorkspaceFolder, file: string) => `${String(folders.indexOf(folder)).padStart(3, '0')}/${file}`;
    const editor = vscode.window.activeTextEditor;
    const loc = editor ? this.store.locate(editor.document.uri) : undefined;
    const current = loc ? keyOf(loc.folder, loc.rel) : undefined;
    // currentFile 模式但沒有作用中的編輯器時，視為 all
    const currentFileOnly = scope === 'currentFile' && editor !== undefined;

    // 函式書籤用目前偵測到的行號；找不到的函式不參與跳轉；側邊欄搜尋啟用時共用同一組比對條件
    const { items: matched, searchActive, emptyReason } = filterNavigationItems(shownBookmarkItems(this.store, this.favorites), {
      fileKey: (i) => keyOf(i.folder, i.file),
      currentFile: current,
      currentFileOnly,
      searchMatch: this.getSearchMatcher?.(),
    });

    if (matched.length === 0) {
      // 和其他跳轉提示一樣用狀態列短暫顯示，不跳出會擋住程式碼的通知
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

    // 開不了的檔案（已被刪除、搬走）跳過，從它的位置繼續找下一個；不然游標不動，每次都挑到同一個而卡住
    let pool = items;
    let fromFile = current;
    let fromLine = editor?.selection.active.line ?? 0;
    let firstMissing: string | undefined;
    for (
      let target = neighbor(pool, fromFile, fromLine, direction, wrap);
      target;
      target = neighbor(pool, fromFile, fromLine, direction, wrap)
    ) {
      // 若跳到的書籤為「需確認」狀態，以 jumpToBookmark 的 5 秒需確認提示為優先，不以搜尋提示覆蓋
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
      firstMissing ??= target.rel;
      const skipped = target.entry.uri.toString();
      pool = pool.filter((i) => i.entry.uri.toString() !== skipped);
      fromFile = target.file;
      fromLine = target.line;
    }
    if (!wrap && pool.length > 0) {
      // 不循環且沒有下一個／上一個（含跳過已刪除的書籤後後面沒有了）：游標不動並以狀態列短暫提示
      const msg = direction === 1 ? vscode.l10n.t('Already at the last bookmark.') : vscode.l10n.t('Already at the first bookmark.');
      this.lastGoStatus = msg;
      vscode.window.setStatusBarMessage(msg, 3000);
      return undefined;
    }
    if (firstMissing !== undefined) {
      notifyMissingBookmarkFile(firstMissing);
    }
    return undefined;
  }

  async editNote(node?: unknown, value?: string): Promise<void> {
    const e = this.entryOf(node);
    if (!e) {
      return this.noBookmark();
    }
    const apply = async (text: string) => {
      await this.store.update(e.folder, (d) =>
        updateBookmark(d, e.bookmark.id, (b) => {
          const v = text.replace(/\r\n/g, '\n').replace(/^\s*\n/, '').trimEnd();
          if (v.trim()) {
            b.note = v;
          } else {
            delete b.note;
          }
          return b;
        }),
      );
    };
    if (value !== undefined) {
      return apply(value);
    }
    await this.notes.open({
      id: `${e.folder.uri.toString()}|bookmark|${e.bookmark.id}`,
      title: bookmarkTitle(e.bookmark),
      subject: `${e.bookmark.file}:${e.bookmark.line + 1}`,
      current: e.bookmark.note,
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

/** 設定 `bookmarks.autoNumber` 開啟時，新書籤依序取得的空號（最多 count 個）。 */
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
