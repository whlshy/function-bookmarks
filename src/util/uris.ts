import * as vscode from 'vscode';
import { normalizeDrive } from './paths';

export function normalizeUri(uri: vscode.Uri): vscode.Uri {
  const p = normalizeDrive(uri.path);
  return p === uri.path ? uri : uri.with({ path: p });
}

export function uriKey(uri: vscode.Uri): string {
  return normalizeUri(uri).toString();
}

export function sameUri(a: vscode.Uri, b: vscode.Uri): boolean {
  return uriKey(a) === uriKey(b);
}
