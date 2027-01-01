import * as fs from 'fs/promises';
import * as vscode from 'vscode';
import { decodeBytes, detectBom, isDefaultUtf8Encoding, isGarbled, isPureAscii, normalizeEncodingName } from '../core/encoding';
import { stripBom } from './bom';
import { isNotFound } from './fsErrors';

interface TextDocumentWithEncoding extends vscode.TextDocument {
  readonly encoding?: string;
}

interface WorkspaceWithDecode {
  decode?: (content: Uint8Array, options?: { uri?: vscode.Uri; encoding?: string }) => Thenable<string>;
}

const REPLACEMENT_CHARACTER = '\uFFFD';

export type DiskReadResult =
  | { status: 'ok'; text: string }
  | { status: 'notFound' }
  | { status: 'unsupported' }
  | { status: 'error' };

export async function decodeFileBytes(
  bytes: Uint8Array,
  uri: vscode.Uri,
  doc?: vscode.TextDocument,
  languageId?: string,
): Promise<string | undefined> {
  if (detectBom(bytes)) {
    return decodeBytes(bytes);
  }
  const docEncoding = (doc as TextDocumentWithEncoding | undefined)?.encoding;
  let encoding: string | undefined;
  let autoGuess = false;
  if (typeof docEncoding === 'string' && docEncoding.trim()) {
    encoding = docEncoding;
  } else {
    const scope = languageId ? { uri, languageId } : uri;
    const filesCfg = vscode.workspace.getConfiguration('files', scope);
    encoding = filesCfg.get<string>('encoding', 'utf8');
    autoGuess = filesCfg.get<boolean>('autoGuessEncoding', false);
  }
  const norm = encoding ? normalizeEncodingName(encoding) : '';
  if (norm !== 'utf16le' && norm !== 'utf16be' && isPureAscii(bytes)) {
    return decodeBytes(bytes);
  }
  if (isDefaultUtf8Encoding(encoding) && !autoGuess) {
    return decodeBytes(bytes);
  }
  const wsDecode = (vscode.workspace as unknown as WorkspaceWithDecode).decode;
  if (typeof wsDecode === 'function') {
    try {
      const options =
        typeof docEncoding === 'string' && docEncoding.trim()
          ? { encoding: docEncoding }
          : autoGuess && isDefaultUtf8Encoding(encoding)
            ? { uri }
            : { encoding, uri };
      return stripBom(await wsDecode(bytes, options));
    } catch {
      return decodeBytes(bytes, encoding);
    }
  }
  if (autoGuess && isDefaultUtf8Encoding(encoding)) {
    return decodeBytes(bytes, 'utf8');
  }
  return decodeBytes(bytes, encoding);
}

export function existsAt(uri: vscode.Uri): Promise<boolean> {
  return Promise.resolve(vscode.workspace.fs.stat(uri)).then(
    () => true,
    () => false,
  );
}

export async function readDiskText(
  uri: vscode.Uri,
  doc?: vscode.TextDocument,
  languageId?: string,
): Promise<DiskReadResult> {
  let bytes: Uint8Array;
  try {
    bytes = uri.scheme === 'file' ? await fs.readFile(uri.fsPath) : await vscode.workspace.fs.readFile(uri);
  } catch (err) {
    return isNotFound(err) ? { status: 'notFound' } : { status: 'error' };
  }
  const text = await decodeFileBytes(bytes, uri, doc, languageId);
  if (text === undefined || (isGarbled(bytes, text) && !doc?.getText().includes(REPLACEMENT_CHARACTER))) {
    return { status: 'unsupported' };
  }
  return { status: 'ok', text };
}
