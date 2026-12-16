import * as fs from 'fs/promises';
import * as vscode from 'vscode';
import { uriKey } from '../util/uris';
import { languageForPath } from '../util/paths';

export interface SourceDoc {
  uri: vscode.Uri;
  languageId: string;
  text: string;
  version: string;
  document?: vscode.TextDocument;
}

export function fromDocument(doc: vscode.TextDocument): SourceDoc {
  const languageId = doc.languageId === 'plaintext' ? (languageForPath(doc.uri.path) ?? doc.languageId) : doc.languageId;
  return { uri: doc.uri, languageId, text: doc.getText(), version: `v${doc.version}`, document: doc };
}

export function openDocumentFor(uri: vscode.Uri): vscode.TextDocument | undefined {
  const key = uriKey(uri);
  return vscode.workspace.textDocuments.find((d) => uriKey(d.uri) === key);
}

export async function loadSource(uri: vscode.Uri): Promise<SourceDoc | undefined> {
  const open = openDocumentFor(uri);
  if (open) {
    return fromDocument(open);
  }
  const lang = languageForPath(uri.path);
  if (lang) {
    try {
      if (uri.scheme === 'file') {
        const [stat, text] = await Promise.all([fs.stat(uri.fsPath), fs.readFile(uri.fsPath, 'utf8')]);
        return { uri, languageId: lang, text, version: `m${Math.trunc(stat.mtimeMs)}:${stat.size}` };
      }
      const stat = await vscode.workspace.fs.stat(uri);
      const bytes = await vscode.workspace.fs.readFile(uri);
      return { uri, languageId: lang, text: new TextDecoder().decode(bytes), version: `m${stat.mtime}:${stat.size}` };
    } catch {
      return undefined;
    }
  }
  try {
    return fromDocument(await vscode.workspace.openTextDocument(uri));
  } catch {
    return undefined;
  }
}
