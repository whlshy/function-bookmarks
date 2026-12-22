import * as vscode from 'vscode';
import { isBookmarkLinkArg, revealLine } from '../bookmarks/commands';
import { reveal } from '../commands';
import { findByPath } from '../detection/engine';
import { SymbolKindName } from '../detection/types';
import { positionArg, stringArg } from '../util/commandArgs';
import { isBookmarkNode, lineArg } from '../util/editorArgs';
import { HOVER_ACTION, HoverActionArg } from '../views/hover';
import { PREVIEW_NOTE_COMMAND } from '../views/noteEditor';
import { COMMANDS, SymbolNode, TreeNode } from '../views/tree';
import { CursorSync } from './cursorSync';
import { registerCommand as reg, Services } from './services';

type ActionServices = Pick<Services, 'store' | 'service' | 'provider' | 'treeView' | 'commands' | 'bookmarks' | 'extras' | 'removalUndo'>;

function isTreeNodeArg(arg: unknown): arg is TreeNode {
  return !!arg && typeof arg === 'object' && !(arg instanceof vscode.Uri) && typeof (arg as { type?: unknown }).type === 'string';
}

class BookmarkActions {
  constructor(
    private readonly s: ActionServices,
    private readonly cursor: CursorSync,
  ) {}

  private isRenameable(node: TreeNode): node is SymbolNode {
    if (node.type !== 'symbol' || node.symbol.kind === 'reference') {
      return false;
    }
    const mark = this.s.store.get(node.uri, node.symbol);
    return !!((mark?.favorite && this.s.store.inActiveSet(mark)) || mark?.alias);
  }

  private get selectedNode(): TreeNode | undefined {
    return this.s.treeView.visible ? this.s.treeView.selection[0] : undefined;
  }

  private async bookmarkAtCursor() {
    const hit = await this.cursor.bookmarkAtCursor();
    if (!hit) {
      void vscode.window.showInformationMessage(vscode.l10n.t('There is no bookmark at the cursor.'));
    }
    return hit;
  }

  private renameNode(node: TreeNode, value: string | undefined): unknown {
    if (isBookmarkNode(node)) {
      return this.s.bookmarks.rename(node, value);
    }
    return node.type === 'favorite' || this.isRenameable(node) ? this.s.commands.rename(node, value) : undefined;
  }

  renameSelected(node: TreeNode | undefined, value: unknown): unknown {
    const target = node ?? this.s.treeView.selection[0];
    return target && this.renameNode(target, stringArg(value));
  }

  async rename(arg: unknown, value: unknown): Promise<unknown> {
    const name = stringArg(value);
    if (isTreeNodeArg(arg)) {
      return this.renameNode(arg, name);
    }
    const hit = await this.bookmarkAtCursor();
    if (!hit) {
      return undefined;
    }
    return hit.kind === 'line' ? this.s.bookmarks.rename({ type: 'bookmark', entry: hit.entry }, name) : this.s.commands.rename(hit.node, name);
  }

  async editTags(arg: unknown, value: unknown): Promise<unknown> {
    const { bookmarks, commands, extras } = this.s;
    const tags = stringArg(value);
    const at = lineArg(arg);
    if (at) {
      return extras.editTags({ type: 'line', ...at }, tags);
    }
    if (isTreeNodeArg(arg)) {
      if (isBookmarkNode(arg)) {
        return bookmarks.editTags(arg, tags);
      }
      return arg.type === 'favorite' || arg.type === 'symbol' ? commands.editTags(arg, tags) : undefined;
    }
    const hit = await this.bookmarkAtCursor();
    if (!hit) {
      return undefined;
    }
    return hit.kind === 'line' ? bookmarks.editTags({ type: 'bookmark', entry: hit.entry }, tags) : commands.editTags(hit.node, tags);
  }

  async remove(arg: unknown): Promise<unknown> {
    const { bookmarks, commands } = this.s;
    if (isTreeNodeArg(arg)) {
      if (isBookmarkNode(arg)) {
        return bookmarks.remove(arg);
      }
      return arg.type === 'favorite' || arg.type === 'symbol' ? commands.setFavorite(arg, false) : undefined;
    }
    const hit = await this.bookmarkAtCursor();
    if (!hit) {
      return undefined;
    }
    return hit.kind === 'line' ? bookmarks.remove({ type: 'bookmark', entry: hit.entry }) : commands.setFavorite(hit.node, false);
  }

  async editNote(arg: unknown): Promise<unknown> {
    const { bookmarks, commands, provider } = this.s;
    const at = lineArg(arg);
    if (at) {
      const hit = await bookmarks.ensureAtLine(at);
      if (!hit) {
        return undefined;
      }
      return hit.kind === 'line'
        ? bookmarks.editNote({ type: 'bookmark', entry: hit.entry })
        : commands.editNote(provider.currentSymbolNode(hit.uri, hit.symbol));
    }
    if (arg instanceof vscode.Uri) {
      return bookmarks.entryOf(undefined) ? bookmarks.editNote() : commands.editNote(undefined);
    }
    if (arg !== undefined) {
      return isBookmarkNode(arg) ? bookmarks.editNote(arg) : commands.editNote(arg as TreeNode);
    }
    if (bookmarks.entryOf(undefined)) {
      return bookmarks.editNote();
    }
    const selected = this.selectedNode;
    return isBookmarkNode(selected) ? bookmarks.editNote(selected) : commands.editNote(selected);
  }

  previewNote(arg: unknown): unknown {
    const { bookmarks, commands } = this.s;
    if (arg instanceof vscode.Uri) {
      return bookmarks.entryOf(undefined) ? bookmarks.previewNote() : commands.previewNote(undefined);
    }
    if (arg === undefined && bookmarks.entryOf(undefined)) {
      return bookmarks.previewNote();
    }
    const target = arg ?? this.selectedNode;
    return isBookmarkNode(target) || isBookmarkLinkArg(target) ? bookmarks.previewNote(target) : commands.previewNote(target as TreeNode);
  }

  async fromHover(arg: HoverActionArg): Promise<unknown> {
    const { commands, service, provider } = this.s;
    const uri = vscode.Uri.parse(arg.uri);
    const hideHover = () => vscode.commands.executeCommand('editor.action.hideHover').then(undefined, () => undefined);
    if (arg.action === 'toggle') {
      const result = await commands.toggleFavoriteAt(uri, arg.path, arg.kind as SymbolKindName, arg.line);
      await hideHover();
      if (result === 'added') {
        const name = arg.path.split('.').pop() ?? arg.path;
        vscode.window.setStatusBarMessage(`$(star-full) ${vscode.l10n.t('Bookmark added: {0}', name)}`, 3000);
      }
      return undefined;
    }
    const file = await service.getForUri(uri);
    const symbol = file && findByPath(file.symbols, arg.path, arg.kind);
    if (!symbol) {
      return undefined;
    }
    const node = provider.currentSymbolNode(uri, symbol);
    if (arg.action === 'tags') {
      await hideHover();
      return commands.editTags(node);
    }
    return arg.action === 'rename' ? commands.rename(node) : commands.editNote(node);
  }
}

export function registerBookmarkActions(s: ActionServices, cursor: CursorSync): vscode.Disposable[] {
  const { bookmarks, commands, removalUndo } = s;
  const actions = new BookmarkActions(s, cursor);
  return [
    reg(COMMANDS.reveal, (uri?: unknown, line?: unknown, startCol?: unknown, endCol?: unknown) =>
      uri instanceof vscode.Uri ? reveal(uri, positionArg(line) ?? 0, positionArg(startCol), positionArg(endCol)) : undefined,
    ),
    reg(COMMANDS.revealLine, (uri?: unknown, line?: unknown) => (uri instanceof vscode.Uri ? revealLine(uri, positionArg(line) ?? 0) : undefined)),
    reg(COMMANDS.openFavorite, (fav) => commands.openFavorite(fav)),
    reg(COMMANDS.openTemplate, (node?: TreeNode) => commands.openTemplate(node)),
    reg(COMMANDS.openBookmark, (arg?: unknown) => bookmarks.openBookmark(arg)),
    reg(HOVER_ACTION, (arg: HoverActionArg) => actions.fromHover(arg)),
    reg(PREVIEW_NOTE_COMMAND, (arg?: unknown) => actions.previewNote(arg)),
    reg('functionBookmarks.addFavorite', (node?: TreeNode) => commands.setFavorite(node, true)),
    reg('functionBookmarks.removeFavorite', (node?: TreeNode) => commands.setFavorite(node, false)),
    reg('functionBookmarks.toggleFavorite', (node?: TreeNode) => commands.setFavorite(node, 'toggle')),
    reg('functionBookmarks.renameDisplayName', (node?: TreeNode, value?: unknown) => actions.renameSelected(node, value)),
    reg('functionBookmarks.editNote', (arg?: unknown) => actions.editNote(arg)),
    reg('functionBookmarks.toggleBookmark', (arg?: unknown) => bookmarks.toggle(lineArg(arg))),
    reg('functionBookmarks.addLabeledBookmark', (arg?: unknown) => bookmarks.addLabeled(undefined, lineArg(arg))),
    reg('functionBookmarks.renameBookmark', (arg?: unknown, value?: unknown) => actions.rename(arg, value)),
    reg('functionBookmarks.editBookmarkTags', (arg?: unknown, value?: unknown) => actions.editTags(arg, value)),
    reg('functionBookmarks.removeBookmark', (arg?: unknown) => actions.remove(arg)),
    reg('functionBookmarks.undoLastRemove', () => removalUndo.undoLast()),
    reg('functionBookmarks.moveBookmarkToCursor', (node?: TreeNode) =>
      node !== undefined && !isBookmarkNode(node) ? undefined : bookmarks.moveToCursor(node),
    ),
    reg('functionBookmarks.moveBookmarkHere', (arg?: unknown, bookmarkId?: unknown) => {
      const at = lineArg(arg);
      return at ? bookmarks.moveHere(at, stringArg(bookmarkId)) : bookmarks.moveToCursor();
    }),
    reg('functionBookmarks.clearBookmarksInFile', (arg?: vscode.Uri | { uri?: vscode.Uri }) =>
      bookmarks.clearFile(arg instanceof vscode.Uri ? arg : arg?.uri),
    ),
    reg('functionBookmarks.clearAllBookmarks', () => bookmarks.clearAll()),
    reg('functionBookmarks.nextBookmark', () => bookmarks.go(1)),
    reg('functionBookmarks.previousBookmark', () => bookmarks.go(-1)),
    reg('functionBookmarks.goToReferenceLine', (node?: TreeNode) => commands.goToReferenceLine(node)),
    reg('functionBookmarks.goToParentBlock', (node?: TreeNode) => commands.goToParentBlock(node)),
  ];
}
