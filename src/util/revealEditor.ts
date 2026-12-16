import * as vscode from 'vscode';
import { chooseJumpTarget, GroupState } from './jumpTarget';
import { uriKey } from './uris';

function groupState(g: vscode.TabGroup): GroupState {
  const input = g.activeTab?.input;
  if (input instanceof vscode.TabInputText) {
    return { viewColumn: g.viewColumn, text: uriKey(input.uri) };
  }
  if (input instanceof vscode.TabInputTextDiff) {
    return { viewColumn: g.viewColumn, diff: { original: uriKey(input.original), modified: uriKey(input.modified) } };
  }
  return { viewColumn: g.viewColumn };
}

function visibleEditor(key: string, viewColumn: number, inDiff = false): vscode.TextEditor | undefined {
  const list = vscode.window.visibleTextEditors.filter((e) => uriKey(e.document.uri) === key);
  return list.find((e) => e.viewColumn === viewColumn) ?? (inDiff ? list.find((e) => e.viewColumn === undefined) : undefined);
}

export async function editorForJump(uri: vscode.Uri): Promise<vscode.TextEditor> {
  const key = uriKey(uri);
  const groups = vscode.window.tabGroups;
  const active = vscode.window.activeTextEditor;
  const choice = chooseJumpTarget({
    target: key,
    activeGroup: groupState(groups.activeTabGroup),
    otherGroups: groups.all.filter((g) => g !== groups.activeTabGroup).map(groupState),
    activeEditor: active && { key: uriKey(active.document.uri), viewColumn: active.viewColumn },
    sideBySide: vscode.workspace.getConfiguration('diffEditor').get<boolean>('renderSideBySide', true),
  });
  switch (choice.kind) {
    case 'activeText':
    case 'otherGroup': {
      const doc = visibleEditor(key, choice.viewColumn)?.document ?? (await vscode.workspace.openTextDocument(uri));
      return vscode.window.showTextDocument(doc, { viewColumn: choice.viewColumn, preserveFocus: false });
    }
    case 'activeDiff':
    case 'diffOtherSide': {
      await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup').then(undefined, () => undefined);
      if (choice.kind === 'diffOtherSide') {
        await vscode.commands.executeCommand('workbench.action.compareEditor.focusOtherSide').then(undefined, () => undefined);
      }
      const editor = visibleEditor(key, choice.viewColumn, true);
      if (editor) {
        return editor;
      }
      break;
    }
  }
  return vscode.window.showTextDocument(uri, { preserveFocus: false });
}
