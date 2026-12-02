import * as vscode from 'vscode';
import { editorForJump } from './util/revealEditor';
import { TemplateResolver } from './django/resolver';
import { findPartial, splitTemplateTarget } from './django/templates';
import { findByPath, findInnermost } from './detection/engine';
import { DetectedSymbol, SymbolKindName } from './detection/types';
import { parseTags } from './bookmarks/model';
import { autoNumbers, ensureBookmarkFileExists, JumpOptions, notifyMissingBookmarkFile } from './bookmarks/commands';
import { BookmarkRemovalUndo } from './bookmarks/removalUndo';
import { cloneSymbolMark } from './bookmarks/removalUndoModel';
import { noticeJoinedSet, pickTags } from './bookmarks/sets';
import { MarkKey, setAlias, setFavorite, setNote, setSymbolExtras, setTags, StoreData, withTag } from './storage/marks';
import { MarkStore } from './storage/store';
import { ResolvedFavorite } from './symbols/favorites';
import { SymbolService } from './symbols/symbolService';
import { NoteEditor } from './views/noteEditor';
import { COMMANDS, FavoriteNode, SymbolNode, TreeNode } from './views/tree';

/** 加入／取消函式書籤的結果：`joined` 表示原本就是書籤，只是加進了目前的書籤組。 */
export type FavoriteSwitch = 'added' | 'removed' | 'joined';

export interface Target {
  uri: vscode.Uri;
  /** 偵測到的符號；收藏中的函式找不到時為 undefined。 */
  symbol?: DetectedSymbol;
  key: Pick<MarkKey, 'path' | 'kind'>;
  name: string;
  line?: number;
}

export async function reveal(uri: vscode.Uri, line: number, startCol = 0, endCol = startCol): Promise<vscode.TextEditor> {
  const editor = await editorForJump(uri);
  const range = new vscode.Range(line, startCol, line, endCol);
  editor.selection = new vscode.Selection(range.start, range.end);
  editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  return editor;
}

export function revealSymbol(uri: vscode.Uri, s: DetectedSymbol): Promise<vscode.TextEditor> {
  return reveal(uri, s.nameLine, s.nameStartCol, s.nameEndCol);
}

interface LinkArg {
  uri: string;
  path: string;
  kind: SymbolKindName;
}

/** 提示中「在預覽中開啟」連結傳來的參數（不是樹狀節點）。 */
function isLinkArg(arg: unknown): arg is LinkArg {
  const a = arg as Partial<LinkArg> | undefined;
  return !!a && typeof a.uri === 'string' && typeof a.path === 'string' && typeof a.kind === 'string';
}

export class Commands {
  constructor(
    private readonly service: SymbolService,
    private readonly store: MarkStore,
    private readonly resolver: TemplateResolver,
    private readonly notes: NoteEditor,
    private readonly removalUndo?: BookmarkRemovalUndo,
  ) {}

  /** 從樹狀節點，或（沒有節點時）從游標所在位置取得目標函式。 */
  async target(node?: TreeNode): Promise<Target | undefined> {
    if (node?.type === 'symbol') {
      return this.fromSymbol(node.uri, node.symbol);
    }
    if (node?.type === 'favorite') {
      const { fav } = node;
      return {
        uri: fav.uri,
        symbol: fav.symbol,
        key: { path: fav.mark.path, kind: fav.mark.kind },
        name: fav.mark.path.split('.').pop() ?? fav.mark.path,
        line: fav.symbol?.nameLine ?? fav.mark.line,
      };
    }
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return undefined;
    }
    const file = await this.service.getSymbols(editor.document);
    const sym = findInnermost(file.symbols, editor.selection.active.line);
    if (!sym || sym.kind === 'reference') {
      void vscode.window.showInformationMessage(vscode.l10n.t('No function at the cursor.'));
      return undefined;
    }
    return this.fromSymbol(editor.document.uri, sym);
  }

  private fromSymbol(uri: vscode.Uri, s: DetectedSymbol): Target {
    return { uri, symbol: s, key: { path: s.path, kind: s.kind }, name: s.name, line: s.nameLine };
  }

  private located(t: Target) {
    const loc = this.store.locate(t.uri);
    if (!loc) {
      void vscode.window.showWarningMessage(vscode.l10n.t('Only files inside a workspace folder can be bookmarked or renamed.'));
      return undefined;
    }
    return { ...loc, key: { file: loc.rel, ...t.key } as MarkKey };
  }

  async setFavorite(node: TreeNode | undefined, value: boolean | 'toggle'): Promise<void> {
    const t = await this.target(node);
    if (!t) {
      return;
    }
    if (t.symbol?.kind === 'reference') {
      return;
    }
    const loc = this.located(t);
    if (!loc) {
      return;
    }
    await this.switchFavorite(t.uri, loc.folder, loc.key, value, t.line);
  }

  /**
   * 加入／取消函式書籤。選了書籤組、這個函式已是書籤但不在組裡（畫面上看不到）時，加入或切換都改成「加進這組」，不會取消；
   * 新加入的函式書籤自動加上組名標籤。
   */
  private async switchFavorite(
    uri: vscode.Uri,
    folder: vscode.WorkspaceFolder,
    key: MarkKey,
    value: boolean | 'toggle',
    line?: number,
  ): Promise<FavoriteSwitch | undefined> {
    const mark = this.store.get(uri, key);
    const set = this.store.activeSet;
    if (set && value !== false && mark?.favorite && !this.store.inActiveSet(mark)) {
      if (!(await this.store.update(folder, (d) => setTags(d, key, withTag(mark.tags, set))))) {
        return undefined;
      }
      noticeJoinedSet(set);
      return 'joined';
    }
    const current = !!mark?.favorite;
    const next = value === 'toggle' ? !current : value;
    const removedSnapshot = current && !next && mark ? cloneSymbolMark(mark) : undefined;
    const ok = await this.store.update(folder, (d) => withAutoNumber(this.store, setFavorite(d, key, next, line), key, !current && next), {
      joinSet: true,
    });
    if (ok && removedSnapshot) {
      this.removalUndo?.record([{ folder, bookmarks: [], symbols: [removedSnapshot] }]);
    }
    // 沒有變化（例如已經是書籤，只更新了行號）也算成功；要變卻沒寫進去（書籤檔壞掉）才算失敗
    return !ok && next !== current ? undefined : next ? 'added' : 'removed';
  }

  /**
   * 重新命名、備註只給已加入書籤的函式（2026-11-20 決定）；已經有名稱或備註的舊資料仍可編輯。
   * 沒加入書籤時：互動操作會提示並提供「加入書籤」按鈕；帶 value 的非互動呼叫直接略過。
   */
  private async requireBookmark(t: Target, loc: { folder: vscode.WorkspaceFolder; key: MarkKey }, existing: boolean, value?: string): Promise<boolean> {
    // 不在目前書籤組裡的函式書籤當成還沒加入（和側邊欄、滑鼠提示一致）：按「加入書籤」會加進這組
    const mark = this.store.get(t.uri, t.key);
    if ((mark?.favorite && this.store.inActiveSet(mark)) || existing) {
      return true;
    }
    if (value !== undefined) {
      return false;
    }
    const add = vscode.l10n.t('Add bookmark');
    const pick = await vscode.window.showInformationMessage(
      vscode.l10n.t('Add "{0}" to bookmarks first to rename it or write a note.', t.key.path),
      add,
    );
    if (pick !== add) {
      return false;
    }
    return (await this.switchFavorite(t.uri, loc.folder, loc.key, true, t.line)) !== undefined;
  }

  async rename(node?: TreeNode, value?: string): Promise<void> {
    const t = await this.target(node);
    if (!t) {
      return;
    }
    const loc = this.located(t);
    if (!loc) {
      return;
    }
    if (!(await this.requireBookmark(t, loc, !!this.store.get(t.uri, t.key)?.alias, value))) {
      return;
    }
    const currentAlias = this.store.get(t.uri, t.key)?.alias;
    const input =
      value ??
      (await vscode.window.showInputBox({
        title: vscode.l10n.t('Display name'),
        prompt: vscode.l10n.t('Original: {0} — leave empty to use the original name', t.key.path),
        value: currentAlias ?? t.name,
        valueSelection: [0, (currentAlias ?? t.name).length],
      }));
    if (input === undefined) {
      return;
    }
    await this.store.update(loc.folder, (d) => setAlias(d, loc.key, input, t.name, t.line));
  }

  /** 函式上方「加入書籤」可點文字：切換指定函式的書籤。 */
  async toggleFavoriteAt(uri: vscode.Uri, path: string, kind: SymbolKindName, line: number): Promise<FavoriteSwitch | undefined> {
    const loc = this.store.locate(uri);
    if (!loc) {
      return undefined;
    }
    return this.switchFavorite(uri, loc.folder, { file: loc.rel, path, kind }, 'toggle', line);
  }

  /** 編輯函式書籤的標籤。 */
  async editTags(node?: TreeNode, value?: string): Promise<void> {
    const t = await this.target(node);
    if (!t) {
      return;
    }
    const loc = this.located(t);
    if (!loc) {
      return;
    }
    const mark = this.store.get(t.uri, t.key);
    const tags =
      value !== undefined ? parseTags(value) : await pickTags(this.store, mark?.tags ?? [], vscode.l10n.t('Tags: {0}', mark?.alias ?? t.name));
    if (tags === undefined) {
      return;
    }
    // 加標籤代表要當成書籤，順便加入函式書籤（並依 autoNumber 設定給空號）
    const added = !mark?.favorite && tags.length > 0;
    await this.store.update(
      loc.folder,
      (d) => setTags(added ? withAutoNumber(this.store, setFavorite(d, loc.key, true, t.line), loc.key, true) : d, loc.key, tags),
      { joinSet: true },
    );
  }

  /** 開啟備註編輯分頁；`value` 有值時直接寫入（測試用）。 */
  async editNote(node?: TreeNode, value?: string): Promise<void> {
    const t = await this.target(node);
    if (!t || t.symbol?.kind === 'reference') {
      return;
    }
    const loc = this.located(t);
    if (!loc) {
      return;
    }
    if (!(await this.requireBookmark(t, loc, !!this.store.get(t.uri, t.key)?.note, value))) {
      return;
    }
    if (value !== undefined) {
      await this.store.update(loc.folder, (d) => setNote(d, loc.key, value, t.line));
      return;
    }
    const mark = this.store.get(t.uri, t.key);
    await this.notes.open({
      id: `${loc.folder.uri.toString()}|${loc.key.file}|${loc.key.kind}|${loc.key.path}`,
      title: mark?.alias ?? t.name,
      subject: t.key.path,
      current: mark?.note,
      apply: async (text) => {
        await this.store.update(loc.folder, (d) => setNote(d, loc.key, text, t.line));
      },
    });
  }

  /** 用 Markdown 預覽分頁查看備註；可從樹狀節點、游標，或提示中的連結（帶 uri／path／kind）呼叫。 */
  async previewNote(arg?: TreeNode | LinkArg): Promise<void> {
    let uri: vscode.Uri;
    let key: Pick<MarkKey, 'path' | 'kind'>;
    let name: string;
    let line: number | undefined;
    if (isLinkArg(arg)) {
      uri = vscode.Uri.parse(arg.uri);
      key = { path: arg.path, kind: arg.kind };
      name = arg.path.split('.').pop() ?? arg.path;
    } else {
      const t = await this.target(arg as TreeNode | undefined);
      if (!t) {
        return;
      }
      ({ uri, key, name, line } = t);
    }
    const mark = this.store.get(uri, key);
    if (!mark?.note) {
      void vscode.window.showInformationMessage(vscode.l10n.t('There is no note on {0}.', key.path));
      return;
    }
    const at = line ?? mark.line;
    const subtitle = `\`${key.path}\` · ${vscode.workspace.asRelativePath(uri, false)}${at !== undefined ? `:${at + 1}` : ''}`;
    await this.notes.preview(mark.alias ?? name, subtitle, mark.note);
  }

  async openFavorite(fav: ResolvedFavorite, options?: JumpOptions): Promise<boolean> {
    // 先確認磁碟檔案存在：剛關閉的分頁仍可能留在 textDocuments 中，避免 getForUri 讀到快取而開出「已刪除」分頁
    if (!(await ensureBookmarkFileExists(fav.uri, fav.mark.file, options))) {
      return false;
    }
    const file = await this.service.getForUri(fav.uri);
    if (!file) {
      if (!options?.silentMissing) {
        notifyMissingBookmarkFile(fav.mark.file);
      }
      return false;
    }
    const sym = findByPath(file.symbols, fav.mark.path, fav.mark.kind);
    if (sym) {
      await revealSymbol(fav.uri, sym);
      return true;
    }
    await reveal(fav.uri, fav.mark.line ?? 0);
    void vscode.window.showWarningMessage(
      vscode.l10n.t('"{0}" was not found; jumped to its last known position.', fav.mark.path),
    );
    return true;
  }

  async openTemplate(node?: TreeNode): Promise<void> {
    if (node?.type !== 'symbol' || !node.symbol.target) {
      return;
    }
    const target = node.symbol.target;
    const uri = await this.resolver.resolve(target, node.uri);
    if (!uri) {
      void vscode.window.showWarningMessage(
        vscode.l10n.t('Template "{0}" was not found. Add its folder to functionBookmarks.django.templateDirs.', target),
      );
      return;
    }
    const { partial } = splitTemplateTarget(target);
    if (partial) {
      const file = await this.service.getForUri(uri);
      const sym = file && findPartial(file.symbols, partial);
      if (sym) {
        await revealSymbol(uri, sym);
        return;
      }
    }
    await reveal(uri, 0);
  }

  async goToReferenceLine(node?: TreeNode): Promise<void> {
    if (node?.type === 'symbol') {
      await revealSymbol(node.uri, node.symbol);
    }
  }

  async goToParentBlock(node?: TreeNode): Promise<void> {
    const n = node as SymbolNode | undefined;
    if (n?.type !== 'symbol' || !n.override) {
      return;
    }
    await revealSymbol(n.override.uri, n.override.symbol);
  }
}

/** 剛加入的函式書籤：設定 autoNumber 開啟時給下一個空號。 */
function withAutoNumber(store: MarkStore, d: StoreData, key: MarkKey, added: boolean): StoreData {
  const n = added ? autoNumbers(store, 1)[0] : undefined;
  return n ? setSymbolExtras(d, key, { number: n }) : d;
}

export type { FavoriteNode };
export { COMMANDS };
