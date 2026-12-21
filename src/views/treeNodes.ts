import * as vscode from 'vscode';
import { BookmarkItem } from '../bookmarks/unified';
import { OverrideInfo } from '../django/resolver';
import { DetectedSymbol, SymbolKindName } from '../detection/types';
import { BookmarkEntry } from '../storage/store';
import { ResolvedFavorite } from '../symbols/favorites';
import { DirTree } from '../symbols/projectTree';

export type SectionId = 'bookmarks' | 'currentFile' | 'project';
export type FilterMode = 'all' | 'bookmarks';
export type BookmarkGrouping = 'file' | 'tag' | 'source';

export interface SectionNode {
  type: 'section';
  section: SectionId;
}
export interface SearchNode {
  type: 'search';
}
export interface SetNode {
  type: 'set';
}
export interface FavoriteNode {
  type: 'favorite';
  fav: ResolvedFavorite;
  parent: SectionNode | BmGroupNode;
}
export interface SymbolNode {
  type: 'symbol';
  scope: 'current' | 'project';
  uri: vscode.Uri;
  symbol: DetectedSymbol;
  parent: TreeNode;
  children: SymbolNode[];
  id: string;
  override?: OverrideInfo;
}
export interface WsFolderNode {
  type: 'wsFolder';
  folder: vscode.WorkspaceFolder;
  parent: SectionNode;
}
export interface DirNode {
  type: 'dir';
  folder: vscode.WorkspaceFolder;
  dir: DirTree;
  parent: TreeNode;
}
export interface FileNode {
  type: 'file';
  folder: vscode.WorkspaceFolder;
  uri: vscode.Uri;
  rel: string;
  parent: TreeNode;
}
export interface BmGroupNode {
  type: 'bmGroup';
  key: string;
  by: BookmarkGrouping;
  uri?: vscode.Uri;
  rel?: string;
  folder?: vscode.WorkspaceFolder;
  items: BookmarkItem[];
  parent: SectionNode;
}
export interface BookmarkNode {
  type: 'bookmark';
  entry: BookmarkEntry;
  parent: SectionNode | BmGroupNode;
}
export type TreeNode =
  | SetNode
  | SearchNode
  | SectionNode
  | FavoriteNode
  | BmGroupNode
  | BookmarkNode
  | SymbolNode
  | WsFolderNode
  | DirNode
  | FileNode;

export const ICONS: Record<SymbolKindName, string> = {
  function: 'symbol-function',
  method: 'symbol-method',
  class: 'symbol-class',
  block: 'symbol-namespace',
  partial: 'symbol-snippet',
  macro: 'symbol-method',
  event: 'symbol-event',
  request: 'cloud',
  heading: 'symbol-key',
  reference: 'go-to-file',
};

export const REFERENCE_KEYWORD: Record<string, string> = {
  'dj-extends': 'extends',
  'dj-include': 'include',
  'blade-include': 'include',
};

export const NOTE_COLOR = 'charts.blue';
export const FOREIGN_COLOR = 'charts.purple';

export const AUTO_COLLAPSE_BOOKMARKS = 30;
export const AUTO_COLLAPSE_GROUPS = 6;

export const COMMANDS = {
  revealLine: 'functionBookmarks.revealLine',
  openBookmark: 'functionBookmarks.openBookmark',
  reveal: 'functionBookmarks.revealSymbol',
  openFavorite: 'functionBookmarks.openFavorite',
  openTemplate: 'functionBookmarks.openTemplate',
};

export function displayName(name: string, alias: string | undefined): string {
  return alias ?? name;
}
