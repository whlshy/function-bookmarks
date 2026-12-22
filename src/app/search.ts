import * as vscode from 'vscode';
import { BookmarkSearchBox } from '../views/searchBox';
import { Services, setContext, VIEW_ID } from './services';

export function createSearchBox(state: vscode.Memento, s: Pick<Services, 'provider' | 'treeView' | 'bookmarks' | 'commands'>): BookmarkSearchBox {
  const { provider, treeView, bookmarks, commands } = s;
  const updateContext = () => void setContext('searching', provider.searching);
  const searchBox = new BookmarkSearchBox(state, {
    onQuery: (q) => {
      const was = provider.searching;
      if (!provider.setQuery(q)) {
        return;
      }
      updateContext();
      if (!was && provider.searching) {
        void treeView.reveal(provider.sections.bookmarks, { expand: true, select: false, focus: false }).then(undefined, () => undefined);
      }
    },
    onEnter: async () => {
      const node = provider.firstMatch();
      if (node?.type === 'bookmark') {
        await bookmarks.openBookmark(node);
      } else if (node?.type === 'favorite') {
        await commands.openFavorite(node.fav);
      }
    },
    onDown: async () => {
      const node = provider.firstMatch();
      if (node) {
        await treeView.reveal(node, { select: true, focus: true }).then(undefined, () => undefined);
      } else {
        await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
      }
    },
  });
  provider.setQuery(searchBox.query);
  updateContext();
  return searchBox;
}
