import * as crypto from 'crypto';
import * as fs from 'fs/promises';
import * as vscode from 'vscode';
import { decodeFileBytes } from '../util/fileText';
import { uriKey } from '../util/uris';
import { languageForPath, mayResolveByContent, resolveDocumentLanguage } from '../util/paths';

export interface SourceDoc {
  uri: vscode.Uri;
  languageId: string;
  text: string;
  version: string;
  document?: vscode.TextDocument;
}

const JUST_CHANGED_MS = 2000;

export function statVersion(stat: { mtimeMs: number; size: number }): string {
  return `m${stat.mtimeMs}:${stat.size}`;
}

function contentVersion(stat: { mtimeMs: number; size: number }, bytes: Uint8Array): string {
  const version = statVersion(stat);
  if (Math.abs(Date.now() - stat.mtimeMs) > JUST_CHANGED_MS) {
    return version;
  }
  return `${version}:${crypto.createHash('sha1').update(bytes).digest('hex')}`;
}

export async function statFile(uri: vscode.Uri): Promise<{ mtimeMs: number; size: number }> {
  if (uri.scheme === 'file') {
    return fs.stat(uri.fsPath);
  }
  const stat = await vscode.workspace.fs.stat(uri);
  return { mtimeMs: stat.mtime, size: stat.size };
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
      const stat = await statFile(uri);
      const bytes = uri.scheme === 'file' ? await fs.readFile(uri.fsPath) : await vscode.workspace.fs.readFile(uri);
      const text = await decodeFileBytes(bytes, uri, undefined, lang);
      if (text === undefined) {
        return undefined;
      }
      const resolved = languageForPath(uri.path, text) ?? lang;
      if (resolved) {
        return { uri, languageId: resolved, text, version: contentVersion(stat, bytes) };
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
