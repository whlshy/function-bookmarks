import * as fs from 'fs/promises';
import * as vscode from 'vscode';
import { uriKey } from '../util/uris';
import { languageForPath, mayResolveByContent, resolveDocumentLanguage } from '../util/paths';

export interface SourceDoc {
  uri: vscode.Uri;
  languageId: string;
  text: string;
  version: string;
  document?: vscode.TextDocument;
}

export function fromDocument(doc: vscode.TextDocument): SourceDoc {
  const text = doc.getText();
  const languageId = resolveDocumentLanguage(doc.languageId, doc.uri.path, text);
  return { uri: doc.uri, languageId, text, version: `v${doc.version}`, document: doc };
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
  if (lang || mayResolveByContent(uri.path)) {
    try {
      if (uri.scheme === 'file') {
        const [stat, text] = await Promise.all([fs.stat(uri.fsPath), fs.readFile(uri.fsPath, 'utf8')]);
        const resolved = languageForPath(uri.path, text) ?? lang;
        if (resolved) {
          return { uri, languageId: resolved, text, version: `m${Math.trunc(stat.mtimeMs)}:${stat.size}` };
        }
      } else {
        const stat = await vscode.workspace.fs.stat(uri);
        const bytes = await vscode.workspace.fs.readFile(uri);
        const text = new TextDecoder().decode(bytes);
        const resolved = languageForPath(uri.path, text) ?? lang;
        if (resolved) {
          return { uri, languageId: resolved, text, version: `m${stat.mtime}:${stat.size}` };
        }
      }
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
