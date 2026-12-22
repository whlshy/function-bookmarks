import * as vscode from 'vscode';
import { FileEvents } from '../util/fileEvents';
import { uriKey } from '../util/uris';
import { languageForPath, resolveDocumentLanguage } from '../util/paths';
import { readSettings } from '../config';
import { applicableRules } from '../core/settings';
import { detectWithRules, rulesCover } from '../core/resolve';
import { DetectedSymbol, RuleError, SymbolKindName } from '../detection/types';
import { fromDocument, loadSource, openDocumentFor, SourceDoc, statFile, statVersion } from './documentSource';

export interface GetSymbolsOptions {
  skipLsp?: boolean;
}

export interface FileSymbols {
  uri: vscode.Uri;
  version: string;
  languageId: string;
  symbols: DetectedSymbol[];
  source: 'rules' | 'languageServer' | 'both' | 'none';
  errors: RuleError[];
}

export const LSP_KIND: Partial<Record<vscode.SymbolKind, SymbolKindName>> = {
  [vscode.SymbolKind.Function]: 'function',
  [vscode.SymbolKind.Method]: 'method',
  [vscode.SymbolKind.Constructor]: 'method',
  [vscode.SymbolKind.Class]: 'class',
  [vscode.SymbolKind.Interface]: 'class',
  [vscode.SymbolKind.Struct]: 'class',
  [vscode.SymbolKind.Enum]: 'class',
  [vscode.SymbolKind.Module]: 'block',
  [vscode.SymbolKind.Namespace]: 'block',
  [vscode.SymbolKind.Package]: 'block',
};

const MAX_CACHE = 2000;

async function diskVersion(uri: vscode.Uri): Promise<string | undefined> {
  try {
    return statVersion(await statFile(uri));
  } catch {
    return undefined;
  }
}

export class SymbolService implements vscode.Disposable {
  private cache = new Map<string, FileSymbols>();
  private inflight = new Map<string, { version: string; languageId: string; promise: Promise<FileSymbols> }>();
  private readonly invalidated = new vscode.EventEmitter<vscode.Uri | undefined>();
  readonly onDidInvalidate = this.invalidated.event;

  private readonly disposables: vscode.Disposable[];

  constructor(files?: FileEvents) {
    const changed = (uri: vscode.Uri) => {
      if (!openDocumentFor(uri)) {
        this.invalidate(uri);
      }
    };
    this.disposables = files ? [files.onDidChange(changed), files.onDidCreate(changed), files.onDidDelete(changed)] : [];
  }

  dispose(): void {
    [...this.disposables, this.invalidated].forEach((d) => d.dispose());
  }

  needsLanguageServer(uri: vscode.Uri): boolean {
    const open = openDocumentFor(uri);
    const lang = open
      ? resolveDocumentLanguage(open.languageId, uri.path, open.getText())
      : languageForPath(uri.path);
    if (!lang) {
      return true;
    }
    return !rulesCover(readSettings(uri), lang, vscode.workspace.asRelativePath(uri, false), uri.path);
  }

  getSymbols(document: vscode.TextDocument): Promise<FileSymbols> {
    return this.getForSource(fromDocument(document));
  }

  async getForUri(uri: vscode.Uri, options: GetSymbolsOptions = {}): Promise<FileSymbols | undefined> {
    const open = openDocumentFor(uri);
    if (open) {
      return this.getForSource(fromDocument(open), options);
    }
    const key = uriKey(uri);
    const cached = this.cache.get(key);
    if (cached && cached.version.startsWith('m')) {
      const version = await diskVersion(uri);
      if (version && version === cached.version && !openDocumentFor(uri) && this.cache.get(key) === cached) {
        this.cache.delete(key);
        this.cache.set(key, cached);
        return cached;
      }
    }
    const src = await loadSource(uri);
    if (!src) {
      this.cache.delete(key);
      return undefined;
    }
    return this.getForSource(src, options);
  }

  getForSource(src: SourceDoc, options: GetSymbolsOptions = {}): Promise<FileSymbols> {
    const key = uriKey(src.uri);
    const cached = this.cache.get(key);
    if (cached && cached.version === src.version && cached.languageId === src.languageId) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return Promise.resolve(cached);
    }
    if (options.skipLsp) {
      return this.compute(src, options);
    }
    const running = this.inflight.get(key);
    if (running && running.version === src.version && running.languageId === src.languageId) {
      return running.promise;
    }
    const entry = { version: src.version, languageId: src.languageId, promise: this.compute(src, options) };
    this.inflight.set(key, entry);
    entry.promise.then(
      (result) => {
        if (this.inflight.get(key) !== entry) {
          return;
        }
        this.inflight.delete(key);
        this.cache.delete(key);
        this.cache.set(key, result);
        if (this.cache.size > MAX_CACHE) {
          let drop = Math.ceil(MAX_CACHE / 10);
          for (const k of this.cache.keys()) {
            if (drop-- <= 0) {
              break;
            }
            this.cache.delete(k);
          }
        }
      },
      () => {
        if (this.inflight.get(key) === entry) {
          this.inflight.delete(key);
        }
      },
    );
    return entry.promise;
  }

  invalidate(uri?: vscode.Uri): void {
    if (uri) {
      this.cache.delete(uriKey(uri));
      this.inflight.delete(uriKey(uri));
    } else {
      this.cache.clear();
      this.inflight.clear();
    }
    this.invalidated.fire(uri);
  }

  private async compute(src: SourceDoc, options: GetSymbolsOptions = {}): Promise<FileSymbols> {
    const settings = readSettings(src.uri);
    const rel = vscode.workspace.asRelativePath(src.uri, false);
    const applicable = applicableRules(settings.rules, src.languageId, rel, src.uri.path);
    const base = { uri: src.uri, version: src.version, languageId: src.languageId };
    const lsp = async () => {
      if (options.skipLsp) {
        return [];
      }
      const doc = src.document ?? (await vscode.workspace.openTextDocument(src.uri).then(undefined, () => undefined));
      return doc ? fromLanguageServer(doc) : [];
    };

    if (settings.source === 'languageServer' || (settings.source === 'rules' && applicable.length === 0)) {
      const symbols = await lsp();
      return { ...base, symbols, source: symbols.length ? 'languageServer' : 'none', errors: [] };
    }
    const r = detectWithRules(src.text, src.languageId, settings, rel, src.uri.path);
    if (settings.source === 'both') {
      return { ...base, symbols: mergeByLine(r.symbols, await lsp()), source: 'both', errors: r.errors };
    }
    return { ...base, symbols: r.symbols, source: 'rules', errors: r.errors };
  }
}

async function fromLanguageServer(document: vscode.TextDocument): Promise<DetectedSymbol[]> {
  let raw: (vscode.DocumentSymbol | vscode.SymbolInformation)[] | undefined;
  try {
    raw = await vscode.commands.executeCommand<(vscode.DocumentSymbol | vscode.SymbolInformation)[]>(
      'vscode.executeDocumentSymbolProvider',
      document.uri,
    );
  } catch {
    return [];
  }
  if (!raw || raw.length === 0) {
    return [];
  }
  if ('children' in raw[0]) {
    return convertDocumentSymbols(raw as vscode.DocumentSymbol[], document, '');
  }
  return (raw as vscode.SymbolInformation[]).flatMap((s) => {
    const kind = LSP_KIND[s.kind];
    if (!kind) {
      return [];
    }
    return [toDetected(s.name, kind, s.location.range, s.location.range, document, s.name, [])];
  });
}

function convertDocumentSymbols(
  symbols: vscode.DocumentSymbol[],
  document: vscode.TextDocument,
  parentPath: string,
): DetectedSymbol[] {
  const out: DetectedSymbol[] = [];
  for (const s of [...symbols].sort((a, b) => a.range.start.compareTo(b.range.start))) {
    const kind = LSP_KIND[s.kind];
    if (!kind) {
      out.push(...convertDocumentSymbols(s.children, document, parentPath));
      continue;
    }
    const path = parentPath ? `${parentPath}.${s.name}` : s.name;
    out.push(
      toDetected(s.name, kind, s.range, s.selectionRange, document, path, convertDocumentSymbols(s.children, document, path)),
    );
  }
  return out;
}

function toDetected(
  name: string,
  kind: SymbolKindName,
  range: vscode.Range,
  selection: vscode.Range,
  document: vscode.TextDocument,
  path: string,
  children: DetectedSymbol[],
): DetectedSymbol {
  return {
    name,
    kind,
    ruleId: 'languageServer',
    startLine: range.start.line,
    endLine: range.end.line,
    nameLine: selection.start.line,
    nameStartCol: selection.start.character,
    nameEndCol: selection.start.line === selection.end.line ? selection.end.character : selection.start.character,
    startOffset: document.offsetAt(range.start),
    endOffset: document.offsetAt(range.end),
    path,
    children,
  };
}

function mergeByLine(primary: DetectedSymbol[], extra: DetectedSymbol[]): DetectedSymbol[] {
  const seen = new Set<string>();
  const walk = (list: DetectedSymbol[]) => {
    for (const s of list) {
      seen.add(`${s.nameLine}:${s.name}`);
      walk(s.children);
    }
  };
  walk(primary);
  const flatten = (list: DetectedSymbol[]): DetectedSymbol[] =>
    list.flatMap((s) => (seen.has(`${s.nameLine}:${s.name}`) ? flatten(s.children) : [{ ...s, children: flatten(s.children) }]));
  return [...primary, ...flatten(extra)].sort((a, b) => a.startOffset - b.startOffset);
}
