import * as vscode from 'vscode';
import { FolderPresence } from '../util/folderPresence';
import { uriKey } from '../util/uris';

export function showFolderAway(presence: FolderPresence): vscode.Disposable {
  const shown = new Map<string, vscode.Disposable>();
  const message = `$(debug-disconnect) ${vscode.l10n.t("Can't reach the project folder. Bookmarks will be updated once it is available again.")}`;
  const hide = (folder: vscode.WorkspaceFolder) => {
    shown.get(uriKey(folder.uri))?.dispose();
    shown.delete(uriKey(folder.uri));
  };
  return vscode.Disposable.from(
    presence.onDidLeave((folder) => shown.set(uriKey(folder.uri), vscode.window.setStatusBarMessage(message))),
    presence.onDidReturn(hide),
    vscode.workspace.onDidChangeWorkspaceFolders((e) => e.removed.forEach(hide)),
    { dispose: () => shown.forEach((shownMessage) => shownMessage.dispose()) },
  );
}
