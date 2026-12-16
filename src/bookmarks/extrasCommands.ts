import * as vscode from 'vscode';
import { bookmarkNumberArg, booleanArg, nullableStringArg } from '../util/commandArgs';
import { extrasArg, numberArg } from '../util/editorArgs';
import { BookmarkExtras } from './extras';

export function registerExtrasCommands(extras: BookmarkExtras): vscode.Disposable[] {
  const reg = (id: string, fn: (...args: any[]) => unknown) => vscode.commands.registerCommand(id, fn);
  return [
    reg('functionBookmarks.setBookmarkNumber', (node?: unknown, value?: unknown, confirmed?: unknown) =>
      extras.setNumber(extrasArg(node), bookmarkNumberArg(value), booleanArg(confirmed)),
    ),
    reg('functionBookmarks.toggleNumberedBookmark', (arg?: unknown, confirmed?: unknown) => {
      const n = numberArg(arg);
      return n === undefined ? extras.setNumber(undefined) : extras.toggleNumber(n, booleanArg(confirmed));
    }),
    reg('functionBookmarks.goToNumberedBookmark', (arg?: unknown) => extras.goToNumber(numberArg(arg))),
    reg('functionBookmarks.tourNext', () => extras.tour(1)),
    reg('functionBookmarks.tourPrevious', () => extras.tour(-1)),
    reg('functionBookmarks.setBookmarkColor', (node?: unknown, value?: unknown) =>
      extras.setColor(extrasArg(node), nullableStringArg(value)),
    ),
    reg('functionBookmarks.setTagColor', (arg?: unknown, value?: unknown) =>
      extras.setTagColor(typeof arg === 'string' ? arg : undefined, nullableStringArg(value)),
    ),
    reg('functionBookmarks.setColorOfTag', (arg?: unknown, value?: unknown) =>
      extras.setTagColor(arg, nullableStringArg(value)),
    ),
  ];
}
