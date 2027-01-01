import * as vscode from 'vscode';
import { FileEvents } from '../util/fileEvents';
import { FolderPresence } from '../util/folderPresence';
import { uriKey } from '../util/uris';
import { DetectedSymbol } from '../detection/types';
import { updateLine } from '../storage/marks';
import { reconcileFile } from '../storage/reconcile';
import { FavoriteEntry, MarkStore } from '../storage/store';
import { SymbolHistory } from '../storage/symbolHistory';
import { statFile } from './documentSource';
import { FileSymbols, SymbolService } from './symbolService';

import { FavoriteStatus, favoriteLineUpdates, resolveFavorite } from '../core/resolve';
import { ResolvedFavoriteLike, sameResolvedFavoriteList } from '../views/treeDiff';

export type { FavoriteStatus };

export interface ResolvedFavorite extends FavoriteEntry {
  symbol?: DetectedSymbol;
  status: FavoriteStatus;
}

async function mapConcurrent<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  if (!items.length) {
    return;
  }
  let next = 0;
  const workers = Math.min(limit, items.length);
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (next < items.length) {
        const item = items[next++];
        await fn(item);
      }
    }),
  );
}

export class FavoritesModel implements vscode.Disposable {
  private items: ResolvedFavorite[] = [];
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private rerun = false;
  private updatingStore = false;
  private disposables: vscode.Disposable[] = [];

  constructor(
    private readonly store: MarkStore,
    private readonly service: SymbolService,
    files: FileEvents,
    private readonly presence: FolderPresence,
    private readonly history?: SymbolHistory,
  ) {
    this.seedFromStore();
    const onFs = (uri: vscode.Uri) => {
      if (this.involves(uri)) {
        this.schedule();
      }
    };
    this.disposables.push(
      files.onDidChange(onFs),
      files.onDidCreate(onFs),
      files.onDidDelete(onFs),
      presence.onDidReturn(() => this.schedule(0)),
      store.onDidChange((e) => {
        if (e && !e.symbolsChanged) {
          return;
        }
        this.pruneHistory();
        const known = new Set(this.items.map((r) => this.itemKey(r)));
        const next = this.buildSeededItems();
        this.replaceItems(next);
        if (!this.updatingStore || next.some((r) => !known.has(this.itemKey(r)))) {
          this.schedule(0);
        }
      }),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.contentChanges.length && this.involves(e.document.uri)) {
          this.schedule();
        }
      }),
      vscode.workspace.onDidCloseTextDocument((d) => this.involves(d.uri) && this.schedule()),
      store.onDidChangeSnapshotProtection(() => this.pruneHistory()),
    );
  }

  dispose(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    [...this.disposables, this.changed].forEach((d) => d.dispose());
  }

  get all(): ResolvedFavorite[] {
    return this.items;
  }

  async whenReady(): Promise<void> {
    while (this.timer || this.running) {
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = undefined;
        void this.refresh();
      }
      if (this.running) {
        await this.running;
      }
    }
  }

  private itemKey(e: FavoriteEntry): string {
    return `${uriKey(e.uri)}::${e.mark.kind}:${e.mark.path}`;
  }

  private seedFromStore(): void {
    this.items = this.buildSeededItems();
  }

  private buildSeededItems(): ResolvedFavorite[] {
    const prev = new Map(this.items.map((r) => [this.itemKey(r), r]));
    return this.store.allFavorites().map((entry) => this.seededItem(entry, prev));
  }

  private seededItem(entry: FavoriteEntry, prev: Map<string, ResolvedFavorite>): ResolvedFavorite {
    const old = prev.get(this.itemKey(entry));
    return old ? { ...old, ...entry } : { ...entry, status: 'ok' };
  }

  private replaceItems(next: ResolvedFavorite[]): void {
    const toComparable = (list: ResolvedFavorite[]): ResolvedFavoriteLike[] =>
      list.map((r) => ({ uriKey: uriKey(r.uri), status: r.status, mark: r.mark, symbol: r.symbol }));
    const changed = !sameResolvedFavoriteList(toComparable(this.items), toComparable(next));
    this.items = next;
    if (changed) {
      this.changed.fire();
    }
  }

  private involves(uri: vscode.Uri): boolean {
    return this.store.hasFavoritesUnder(uri);
  }

  private pruneHistory(): void {
    if (!this.history) {
      return;
    }
    const brokenPrefixes = (vscode.workspace.workspaceFolders ?? [])
      .filter((f) => this.store.isBroken(f))
      .map((f) => `${uriKey(f.uri)}/`);
    const active = this.store.symbolMarkFileKeys();
    this.history.prune((k) => active.has(k) || this.store.isSnapshotProtected(k) || brokenPrefixes.some((p) => k.startsWith(p)));
  }

  schedule(delay = 300): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.refresh();
    }, delay);
  }

  refresh(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (this.running) {
      this.rerun = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.rerun = false;
        await this.resolveAll();
      } while (this.rerun);
    })().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async symbolsIn(folder: vscode.WorkspaceFolder, uri: vscode.Uri): Promise<FileSymbols | undefined> {
    const file = await this.service.getForUri(uri);
    if (file) {
      return file;
    }
    const exists = await this.presence.read(folder, () => statFile(uri)).then(
      () => true,
      () => false,
    );
    const retried = exists ? await this.service.getForUri(uri) : undefined;
    if (exists && !retried) {
      await this.presence.check(folder);
    }
    return retried;
  }

  private async resolveAll(): Promise<void> {
    const initial = this.store.allFavorites().filter((entry) => !this.presence.isAway(entry.folder));
    const uniqueFiles = new Map<string, { folder: vscode.WorkspaceFolder; rel: string; uri: vscode.Uri }>();
    for (const entry of initial) {
      const key = uriKey(entry.uri);
      if (!uniqueFiles.has(key)) {
        uniqueFiles.set(key, { folder: entry.folder, rel: entry.mark.file, uri: entry.uri });
      }
    }
    const fastFiles: { key: string; folder: vscode.WorkspaceFolder; rel: string; uri: vscode.Uri }[] = [];
    const slowFiles: { key: string; folder: vscode.WorkspaceFolder; rel: string; uri: vscode.Uri }[] = [];
    for (const [key, info] of uniqueFiles) {
      if (this.service.needsLanguageServer(info.uri)) {
        slowFiles.push({ key, ...info });
      } else {
        fastFiles.push({ key, ...info });
      }
    }

    const byFile = new Map<string, FileSymbols | undefined>();
    const reconcileBatch = async (batch: typeof fastFiles, concurrency: number) => {
      const byFolder = new Map<
        vscode.WorkspaceFolder,
        { key: string; rel: string; uri: vscode.Uri; symbols: DetectedSymbol[] }[]
      >();
      await mapConcurrent(batch, concurrency, async (item) => {
        const file = await this.symbolsIn(item.folder, item.uri);
        byFile.set(item.key, file);
        if (file) {
          const list = byFolder.get(item.folder) ?? [];
          list.push({ key: item.key, rel: item.rel, uri: item.uri, symbols: file.symbols });
          byFolder.set(item.folder, list);
        }
      });
      if (byFolder.size) {
        this.updatingStore = true;
        try {
          for (const [folder, updates] of byFolder) {
            await this.store.update(folder, (d) =>
              updates.reduce((acc, u) => reconcileFile(acc, u.rel, u.symbols, this.history?.get(u.key)), d),
            );
            if (!this.store.isBroken(folder)) {
              for (const u of updates) {
                if (this.store.hasSymbolMarks(u.uri)) {
                  this.history?.record(u.key, u.symbols);
                }
              }
            }
          }
        } finally {
          this.updatingStore = false;
        }
      }
    };

    const buildResolved = (): ResolvedFavorite[] => {
      const prev = new Map(this.items.map((r) => [this.itemKey(r), r]));
      const resolved: ResolvedFavorite[] = [];
      for (const entry of this.store.allFavorites()) {
        const key = uriKey(entry.uri);
        if (!byFile.has(key)) {
          resolved.push(this.seededItem(entry, prev));
          continue;
        }
        const file = byFile.get(key);
        if (!file) {
          resolved.push(this.presence.isAway(entry.folder) ? this.seededItem(entry, prev) : { ...entry, status: 'noFile' });
          continue;
        }
        resolved.push({ ...entry, ...resolveFavorite(entry.mark, file.symbols) });
      }
      return resolved;
    };

    if (fastFiles.length) {
      await reconcileBatch(fastFiles, 8);
      if (slowFiles.length) {
        this.replaceItems(buildResolved());
      }
    }
    if (slowFiles.length) {
      await reconcileBatch(slowFiles, 2);
    }

    const resolved = buildResolved();
    this.replaceItems(resolved);

    const lineUpdates = new Map<vscode.WorkspaceFolder, { mark: FavoriteEntry['mark']; line: number }[]>();
    for (const { item, line } of favoriteLineUpdates(resolved)) {
      const list = lineUpdates.get(item.folder) ?? [];
      list.push({ mark: item.mark, line });
      lineUpdates.set(item.folder, list);
    }
    if (lineUpdates.size) {
      this.updatingStore = true;
      try {
        for (const [folder, updates] of lineUpdates) {
          await this.store.update(folder, (d) => updates.reduce((acc, u) => updateLine(acc, u.mark, u.line), d));
        }
      } finally {
        this.updatingStore = false;
      }
    }
    this.pruneHistory();
  }
}
