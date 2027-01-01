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
import { applyNoteTarget, NoteEditor, PersistedNoteTarget } from './views/noteEditor';
import { COMMANDS, FavoriteNode, SymbolNode, TreeNode } from './views/tree';

export type FavoriteSwitch = 'added' | 'removed' | 'joined';

export interface Target {
  uri: vscode.Uri;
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
    return !ok && next !== current ? undefined : next ? 'added' : 'removed';
  }

  private async requireBookmark(t: Target, loc: { folder: vscode.WorkspaceFolder; key: MarkKey }, existing: boolean, value?: string): Promise<boolean> {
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

  async toggleFavoriteAt(uri: vscode.Uri, path: string, kind: SymbolKindName, line: number): Promise<FavoriteSwitch | undefined> {
    const loc = this.store.locate(uri);
    if (!loc) {
      return undefined;
    }
    return this.switchFavorite(uri, loc.folder, { file: loc.rel, path, kind }, 'toggle', line);
  }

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
    const added = !mark?.favorite && tags.length > 0;
    await this.store.update(
      loc.folder,
      (d) => setTags(added ? withAutoNumber(this.store, setFavorite(d, loc.key, true, t.line), loc.key, true) : d, loc.key, tags),
      { joinSet: true },
    );
  }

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
    const title = mark?.alias ?? t.name;
    const persisted: PersistedNoteTarget = {
      kind: 'symbol',
      folder: loc.folder.uri.toString(),
      file: loc.key.file,
      symbolKind: loc.key.kind,
      path: loc.key.path,
      title,
      line: t.line,
    };
    await this.notes.open({
      id: `${loc.folder.uri.toString()}|${loc.key.file}|${loc.key.kind}|${loc.key.path}`,
      title,
      subject: t.key.path,
      current: mark?.note,
      persisted,
      apply: (text) => applyNoteTarget(this.store, persisted, text),
    });
  }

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
    if (!(await ensureBookmarkFileExists(fav.uri, fav.mark.file, options))) {
      return false;
    }
    const file = await this.service.getForUri(fav.uri);
    if (!file) {
      if (!options?.silentMissing) {
        await notifyMissingBookmarkFile(fav.uri, fav.mark.file);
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
        node.symbol.ruleId === 'blade-include'
          ? vscode.l10n.t('View "{0}" was not found in resources/views.', target)
          : vscode.l10n.t('Template "{0}" was not found. Add its folder to functionBookmarks.django.templateDirs.', target),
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

function withAutoNumber(store: MarkStore, d: StoreData, key: MarkKey, added: boolean): StoreData {
  const n = added ? autoNumbers(store, 1)[0] : undefined;
  return n ? setSymbolExtras(d, key, { number: n }) : d;
}

export type { FavoriteNode };
export { COMMANDS };
