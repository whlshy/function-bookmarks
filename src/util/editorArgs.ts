import * as vscode from 'vscode';
import type { BmGroupNode, BookmarkNode } from '../views/tree';
import { uriKey } from './uris';

export function lineArg(arg: unknown): { uri: vscode.Uri; line: number } | undefined {
  const a = arg as { lineNumber?: unknown; uri?: unknown } | undefined;
  return a && typeof a.lineNumber === 'number' && a.uri instanceof vscode.Uri ? { uri: a.uri, line: a.lineNumber - 1 } : undefined;
}

export function isBookmarkNode(n: unknown): n is BookmarkNode {
  return (n as BookmarkNode | undefined)?.type === 'bookmark';
}

export function extrasArg(arg: unknown): unknown {
  const at = lineArg(arg);
  return at ? { type: 'line', ...at } : arg instanceof vscode.Uri ? undefined : arg;
}

export function numberArg(arg: unknown): number | undefined {
  return typeof arg === 'number' ? arg : typeof (arg as { number?: unknown } | undefined)?.number === 'number' ? (arg as { number: number }).number : undefined;
}

export function sourceArg(arg?: unknown): string | undefined {
  return typeof arg === 'string' ? arg : (arg as { by?: string } | undefined)?.by === 'source' ? (arg as { key: string }).key : undefined;
}

export function fileGroupKey(arg?: unknown): string | undefined {
  if (typeof arg === 'string') {
    return arg;
  }
  if (arg instanceof vscode.Uri) {
    return uriKey(arg);
  }
  const g = arg as Partial<BmGroupNode> | undefined;
  if (g?.type === 'bmGroup' && g.by === 'file') {
    return g.uri ? uriKey(g.uri) : g.key;
  }
  return undefined;
}
