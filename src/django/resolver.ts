import * as path from 'path';
import { uriKey } from '../util/uris';
import { normalizeDrive, relativeUnder } from '../util/paths';
import * as vscode from 'vscode';
import { projectGlobs, templateDirs } from '../config';
import { DetectedSymbol } from '../detection/types';
import { SymbolService } from '../symbols/symbolService';
import { bladeViewFile, findOverrides, pickClosest, splitTemplateTarget } from './templates';

export interface OverrideInfo {
  uri: vscode.Uri;
  label: string;
  symbol: DetectedSymbol;
}

function escapeGlob(s: string): string {
  return s.replace(/[[\]{}()*?!]/g, (c) => `[${c}]`);
}

export class TemplateResolver implements vscode.Disposable {
  private cache = new Map<string, Promise<vscode.Uri | undefined>>();
  private disposables: vscode.Disposable[] = [];

  constructor(private readonly service: SymbolService) {
    const w = vscode.workspace.createFileSystemWatcher('**/*.{html,htm,djhtml,jinja,jinja2,j2,txt,blade.php}', false, true, false);
    const clear = () => this.cache.clear();
    this.disposables.push(w, w.onDidCreate(clear), w.onDidDelete(clear), vscode.workspace.onDidRenameFiles(clear));
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  resolve(target: string, from: vscode.Uri): Promise<vscode.Uri | undefined> {
    const folder = vscode.workspace.getWorkspaceFolder(from);
    const blade = from.path.toLowerCase().endsWith('.blade.php');
    const file = blade ? bladeViewFile(target) : splitTemplateTarget(target).file;
    const key = `${folder ? uriKey(folder.uri) : ''}|${file}|${path.posix.dirname(normalizeDrive(from.path))}`;
    let p = this.cache.get(key);
    if (!p) {
      p = this.lookup(file, from, folder, blade);
      this.cache.set(key, p);
    }
    return p;
  }

  private async lookup(file: string, from: vscode.Uri, folder: vscode.WorkspaceFolder | undefined, blade: boolean): Promise<vscode.Uri | undefined> {
    if (!file || file.includes('..')) {
      return undefined;
    }
    const folders = folder ? [folder, ...(vscode.workspace.workspaceFolders ?? []).filter((f) => f !== folder)] : vscode.workspace.workspaceFolders ?? [];
    for (const f of folders) {
      for (const dir of blade ? ['resources/views'] : templateDirs(f.uri)) {
        const uri = vscode.Uri.joinPath(f.uri, ...dir.split(/[\\/]/).filter(Boolean), ...file.split('/'));
        if (await vscode.workspace.fs.stat(uri).then(() => true, () => false)) {
          return uri;
        }
      }
    }
    for (const f of folders) {
      const { exclude } = projectGlobs(f.uri);
      const found = await vscode.workspace.findFiles(
        new vscode.RelativePattern(f, `**/${blade ? 'views' : 'templates'}/${escapeGlob(file)}`),
        exclude.length ? `{${exclude.join(',')}}` : undefined,
        50,
      );
      if (found.length) {
        const rels = found.map((u) => relativeUnder(f.uri.path, u.path) ?? u.path);
        const fromRel = relativeUnder(f.uri.path, from.path) ?? from.path;
        const pick = pickClosest(fromRel, rels);
        return found[rels.indexOf(pick!)];
      }
    }
    return undefined;
  }

  async overrides(uri: vscode.Uri, symbols: DetectedSymbol[]): Promise<Map<string, OverrideInfo>> {
    const found = await findOverrides<vscode.Uri>(
      symbols,
      async (target, parent) => {
        const resolved = await this.resolve(target, parent ?? uri);
        if (!resolved) {
          return undefined;
        }
        const file = await this.service.getForUri(resolved);
        return file ? { template: resolved, key: uriKey(resolved), symbols: file.symbols } : undefined;
      },
      uriKey(uri),
    );
    const out = new Map<string, OverrideInfo>();
    for (const [name, a] of found) {
      out.set(name, { uri: a.template, label: vscode.workspace.asRelativePath(a.template, false), symbol: a.symbol });
    }
    return out;
  }
}
