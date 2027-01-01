import * as fs from 'fs/promises';
import * as vscode from 'vscode';
import { normalizeLineEndings } from '../core/encoding';
import { findByPath, findInnermost } from '../detection/engine';
import { DetectedSymbol } from '../detection/types';
import { BranchState } from '../git/branch';
import { BranchChange, BranchService } from '../git/branchService';
import { renamePath, updateBookmarksInFile } from '../storage/marks';
import { Located, MarkStore } from '../storage/store';
import { openDocumentFor } from '../symbols/documentSource';
import { SymbolService } from '../symbols/symbolService';
import { languageForPath, resolveDocumentLanguage } from '../util/paths';
import { FileEvents } from '../util/fileEvents';
import { DiskReadResult, readDiskText } from '../util/fileText';
import { FolderPresence } from '../util/folderPresence';
import { isNotFound } from '../util/fsErrors';
import { uriKey } from '../util/uris';
import { BranchPosition, isBlockReplace, isWholeDocumentReplace, LineBookmark, LineChange, makeAnchor } from './model';
import { applyLineChangeBatches, LineChangeBatch, onLineDeleteSetting, toLineChanges } from './tracker';
import {
  BranchRelocateResult,
  conflictRegions,
  relocate,
  relocateBookmarks,
  relocateOnBranch,
  splitLines,
  updateLineHashes,
} from './relocate';
import { RenameDetector, hashText, sameHashes } from './renameDetector';
import { FileSnapshots } from './snapshots';

const MAX_BUSY_RETRIES = 60;
const MAX_RELOAD_WAITS = 4;

function branchName(id: string | undefined): string | undefined {
  return id && !id.startsWith('@') ? id : undefined;
}

export class ExternalChangeWatcher implements vscode.Disposable {
  private readonly snapshots: FileSnapshots;
  private pendingReload = new Set<string>();
  private pendingEditorChanges = new Map<string, { batches: LineChangeBatch[]; useDiff: boolean }>();
  private flushing = new Map<string, Promise<void>>();
  private busyRetries = new Map<string, number>();
  private reloadWaits = new Map<string, number>();
  private renameWaits = new Map<string, number>();
  private readonly renames = new RenameDetector();
  private pending = new Map<string, vscode.Uri>();
  private timer: NodeJS.Timeout | undefined;
  private conflictTimers = new Map<string, NodeJS.Timeout>();
  private conflictLost = new Map<string, Set<string>>();
  private running: Promise<void> | undefined;
  private seedTimer: NodeJS.Timeout | undefined;
  private retryTimers = new Set<NodeJS.Timeout>();
  private versionSeq = 0;
  private lastBookmarked = new Set<string>();
  private deferredPrune = false;
  private disposables: vscode.Disposable[] = [];

  constructor(
    private readonly store: MarkStore,
    private readonly service: SymbolService,
    state: vscode.Memento,
    private readonly branches: BranchService,
    files: FileEvents,
    private readonly presence: FolderPresence,
  ) {
    this.snapshots = new FileSnapshots(state);
    this.lastBookmarked = new Set(this.bookmarkedUris().map(uriKey));
    const onFs = (uri: vscode.Uri) => {
      if (!openDocumentFor(uri) && this.has(uri)) {
        this.schedule([uri]);
      }
    };
    this.disposables.push(
      files.onDidChange(onFs),
      files.onDidCreate((uri) => {
        this.renames.noteCreated(uri);
        if (this.has(uri)) {
          this.schedule([uri]);
        }
      }),
      files.onDidDelete((uri) => {
        if (this.has(uri)) {
          this.schedule([uri]);
        }
      }),
      vscode.workspace.onDidChangeTextDocument((e) => this.onChange(e)),
      vscode.workspace.onDidOpenTextDocument((doc) => this.has(doc.uri) && this.schedule([doc.uri])),
      vscode.workspace.onDidCloseTextDocument((doc) => this.onClose(doc)),
      vscode.workspace.onDidSaveTextDocument((doc) => {
        if (!this.has(doc.uri)) {
          return;
        }
        const key = uriKey(doc.uri);
        if (this.pendingReload.has(key) || this.flushing.has(key)) {
          void this.flushEditorChanges(doc);
        } else {
          this.remember(doc.uri, hashText(doc.getText()));
        }
      }),
      vscode.window.onDidChangeWindowState((s) => s.focused && this.checkAll()),
      store.onDidChange(() => this.scheduleSeed()),
      store.onDidRecoverFromBroken(() => this.checkAll()),
      presence.onDidReturn((folder) => this.schedule(this.bookmarkedUris(folder), 0)),
      store.onDidChangeSnapshotProtection(() => {
        if (this.deferredPrune) {
          this.scheduleSeed();
        }
      }),
      branches.onDidChange((e) => this.onBranchChange(e)),
    );
  }

  dispose(): void {
    clearTimeout(this.timer);
    clearTimeout(this.seedTimer);
    this.retryTimers.forEach((t) => clearTimeout(t));
    this.conflictTimers.forEach((t) => clearTimeout(t));
    this.snapshots.dispose();
    this.disposables.forEach((d) => d.dispose());
  }

  flushPersist(): Promise<void> {
    return this.snapshots.flush();
  }

  async init(): Promise<void> {
    this.checkAll();
    await this.idle();
  }

  checkAll(): void {
    this.schedule(this.bookmarkedUris(), 0);
  }

  async idle(): Promise<void> {
    await this.store.waitOppositeCheck();
    while (this.seedTimer || this.timer || this.running || this.retryTimers.size || this.flushing.size) {
      if (this.seedTimer) {
        clearTimeout(this.seedTimer);
        this.seedTimer = undefined;
        this.seed();
      }
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = undefined;
        void this.run();
      }
      if (this.running) {
        await this.running;
      } else if (this.flushing.size) {
        await Promise.all(this.flushing.values());
      } else if (this.retryTimers.size) {
        await new Promise((r) => setTimeout(r, 50));
      }
    }
  }

  flushEditorChanges(doc: vscode.TextDocument): Promise<void> {
    const key = uriKey(doc.uri);
    const active = this.flushing.get(key);
    if (active) {
      return active;
    }
    if (!this.pendingReload.has(key)) {
      return Promise.resolve();
    }
    const buffered = this.pendingEditorChanges.get(key);
    this.pendingReload.delete(key);
    this.pendingEditorChanges.delete(key);
    this.pending.delete(key);
    if (!this.snapshots.has(key)) {
      return Promise.resolve();
    }
    const task = (async () => {
      if (buffered && !buffered.useDiff && buffered.batches.length > 0) {
        await applyLineChangeBatches(this.store, doc, buffered.batches);
      } else {
        await this.relocateBuffer(doc);
      }
      this.remember(doc.uri, hashText(doc.getText()));
      this.scheduleConflictCheck(doc);
    })().finally(() => {
      this.flushing.delete(key);
    });
    this.flushing.set(key, task);
    return task;
  }

  private keyInFolder(fileUriKey: string, folder: vscode.WorkspaceFolder): boolean {
    try {
      const loc = this.store.locate(vscode.Uri.parse(fileUriKey));
      return !!loc && uriKey(loc.folder.uri) === uriKey(folder.uri);
    } catch {
      return false;
    }
  }

  snapshotBranches(uri: vscode.Uri): string[] {
    return this.snapshots.branches(uriKey(uri));
  }

  forgetBranches(names: string[], folder?: vscode.WorkspaceFolder): void {
    this.snapshots.forgetBranches(names, folder ? (k) => this.keyInFolder(k, folder) : undefined);
  }

  rememberedBranches(folder?: vscode.WorkspaceFolder): string[] {
    return this.snapshots.rememberedBranches(folder ? (k) => this.keyInFolder(k, folder) : undefined);
  }

  private has(uri: vscode.Uri): boolean {
    return uri.scheme === 'file' && this.store.bookmarksFor(uri, { includeHidden: true }).length > 0;
  }

  private bookmarkedUris(folder?: vscode.WorkspaceFolder): vscode.Uri[] {
    const seen = new Map<string, vscode.Uri>();
    for (const e of this.store.allBookmarks({ includeHidden: true })) {
      if (!folder || e.folder.uri.toString() === folder.uri.toString()) {
        seen.set(uriKey(e.uri), e.uri);
      }
    }
    return [...seen.values()];
  }

  private schedule(uris: vscode.Uri[], delay = 300): void {
    for (const u of uris) {
      this.pending.set(uriKey(u), u);
    }
    if (!this.pending.size) {
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.run();
    }, delay);
  }

  private run(): Promise<void> {
    if (this.running) {
      return this.running;
    }
    this.running = (async () => {
      while (this.pending.size) {
        const batch = [...this.pending.values()];
        this.pending.clear();
        const branchCache = new Map<string, Promise<BranchState | undefined>>();
        const deferSave = batch.length > 1;
        let next = 0;
        const workers = Math.min(8, batch.length);
        await Promise.all(
          Array.from({ length: workers }, async () => {
            while (next < batch.length) {
              const uri = batch[next++];
              try {
                await this.sync(uri, branchCache, deferSave);
              } catch {
              }
            }
          }),
        );
        if (deferSave) {
          await this.store.flush().catch(() => undefined);
        }
      }
    })().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private readDisk(
    uri: vscode.Uri,
    doc?: vscode.TextDocument,
    languageId?: string,
  ): Promise<DiskReadResult> {
    return readDiskText(uri, doc, languageId);
  }

  private async existsOnDisk(uri: vscode.Uri): Promise<'exists' | 'notFound' | 'error'> {
    try {
      if (uri.scheme === 'file') {
        await fs.stat(uri.fsPath);
      } else {
        await vscode.workspace.fs.stat(uri);
      }
      return 'exists';
    } catch (err) {
      return isNotFound(err) ? 'notFound' : 'error';
    }
  }

  private retryLater(uri: vscode.Uri, countBusy = true): void {
    const key = uriKey(uri);
    if (countBusy) {
      this.busyRetries.set(key, (this.busyRetries.get(key) ?? 0) + 1);
    }
    const t = setTimeout(() => {
      this.retryTimers.delete(t);
      this.schedule([uri], 0);
    }, 500);
    this.retryTimers.add(t);
  }

  private async branchFor(
    uri: vscode.Uri,
    loc: Located,
    branchCache?: Map<string, Promise<BranchState | undefined>>,
  ): Promise<{ id?: string; name?: string } | 'busy'> {
    const fkey = uriKey(loc.folder.uri);
    let p = branchCache?.get(fkey);
    if (!p) {
      p = this.branches.read(loc.folder);
      branchCache?.set(fkey, p);
    }
    const br = await p;
    const key = uriKey(uri);
    if (br?.busy && (this.busyRetries.get(key) ?? 0) < MAX_BUSY_RETRIES) {
      this.retryLater(uri);
      return 'busy';
    }
    this.busyRetries.delete(key);
    return { id: br?.id, name: br?.name };
  }

  private async sync(
    uri: vscode.Uri,
    branchCache?: Map<string, Promise<BranchState | undefined>>,
    deferSave = false,
  ): Promise<void> {
    if (!this.has(uri)) {
      return;
    }
    const loc = this.store.locate(uri);
    if (!loc || this.store.isBroken(loc.folder) || this.presence.isAway(loc.folder)) {
      return;
    }
    const doc = openDocumentFor(uri);
    let text: string;
    let languageId: string | undefined;
    const key = uriKey(uri);
    let fromDisk = false;
    if (doc) {
      if (doc.isDirty && this.pendingReload.has(key)) {
        await this.flushEditorChanges(doc);
        this.checkConflicts(doc);
        return;
      }
      text = doc.getText();
      languageId = resolveDocumentLanguage(doc.languageId, uri.path, text);
      if (!doc.isUntitled) {
        if (!doc.isDirty) {
          const disk = await this.readDisk(uri, doc, languageId);
          if (disk.status === 'notFound') {
            await this.missing(uri, loc, branchCache);
            return;
          }
          if (disk.status === 'ok' && normalizeLineEndings(disk.text) !== normalizeLineEndings(text)) {
            const waits = this.reloadWaits.get(key) ?? 0;
            if (waits < MAX_RELOAD_WAITS) {
              this.reloadWaits.set(key, waits + 1);
              this.retryLater(uri, false);
              return;
            }
            text = disk.text;
            languageId = resolveDocumentLanguage(doc.languageId, uri.path, text);
            fromDisk = true;
          }
        } else if ((await this.existsOnDisk(uri)) === 'notFound') {
          await this.missing(uri, loc, branchCache);
          return;
        }
      }
      this.reloadWaits.delete(key);
      this.renameWaits.delete(key);
    } else {
      const disk = await this.readDisk(uri, undefined, languageForPath(uri.path));
      if (disk.status === 'notFound') {
        await this.missing(uri, loc, branchCache);
        return;
      }
      if (disk.status !== 'ok') {
        return;
      }
      text = disk.text;
      this.reloadWaits.delete(key);
      this.renameWaits.delete(key);
      languageId = languageForPath(uri.path, text);
    }
    await this.apply(uri, text, languageId, fromDisk, branchCache, deferSave);
    if (doc && !fromDisk) {
      this.checkConflicts(doc);
    }
  }

  private async apply(
    uri: vscode.Uri,
    text: string,
    languageId: string | undefined,
    fromDisk = false,
    branchCache?: Map<string, Promise<BranchState | undefined>>,
    deferSave = false,
  ): Promise<void> {
    const key = uriKey(uri);
    const loc = this.store.locate(uri);
    if (!loc || this.store.isBroken(loc.folder)) {
      return;
    }
    const br = await this.branchFor(uri, loc, branchCache);
    if (br === 'busy' || this.store.isBroken(loc.folder)) {
      return;
    }
    const hashes = hashText(text);
    const old = this.snapshots.content(key);
    const prevId = this.snapshots.branchOf(key);
    if (!old) {
      this.pendingReload.delete(key);
      this.pendingEditorChanges.delete(key);
      this.remember(uri, hashes, br.id);
      return;
    }
    const switched = prevId !== undefined && br.id !== undefined && prevId !== br.id;
    if (sameHashes(old, hashes)) {
      this.pendingReload.delete(key);
      this.pendingEditorChanges.delete(key);
      if (br.id !== undefined && prevId !== br.id) {
        this.snapshots.setBranch(key, br.id);
      }
      await this.heal(uri, splitLines(text));
      return;
    }
    const all = this.store.bookmarksFor(uri, { includeHidden: true });
    if (!all.length) {
      this.pendingReload.delete(key);
      this.pendingEditorChanges.delete(key);
      this.remember(uri, hashes, br.id);
      return;
    }
    const lines = splitLines(text);
    const symbols = await this.symbolsOf(uri, text, languageId);
    const prevName = switched ? branchName(prevId) : undefined;
    const results = relocateOnBranch({
      bookmarks: all.map((b) => ({ ...b, hidden: !this.store.isVisible(loc.folder, b) })),
      oldHashes: old,
      newLines: lines,
      switched,
      prevBranch: prevName,
      curBranch: br.name,
      curSnapshot: br.name ? this.snapshots.branchSnapshot(key, br.name) : undefined,
      symbolStart: (p) => findByPath(symbols, p)?.startLine,
    });
    const doc = openDocumentFor(uri);
    if (doc && !fromDisk && doc.getText() !== text) {
      this.schedule([uri], 0);
      return;
    }
    if (this.store.isBroken(loc.folder)) {
      return;
    }
    if (prevName) {
      this.snapshots.saveBranch(key, prevName, old);
    }
    this.pendingReload.delete(key);
    this.pendingEditorChanges.delete(key);
    this.remember(uri, hashes, br.id);
    this.trackConflictLost(key, lines, results);
    await this.write(loc, results, lines, symbols, deferSave);
  }

  private async heal(uri: vscode.Uri, lines: string[]): Promise<void> {
    const loc = this.store.locate(uri);
    if (!loc) {
      return;
    }
    const regions = conflictRegions(lines);
    const ok = (b: LineBookmark) =>
      (b.status === 'lost' || b.status === 'notOnBranch') &&
      !!b.anchor &&
      this.store.isVisible(loc.folder, b) &&
      lines[b.line]?.trim() === b.anchor.text &&
      !regions.some(([s, e]) => b.line >= s && b.line <= e);
    if (!this.store.bookmarksFor(uri).some(ok)) {
      return;
    }
    await this.store.update(loc.folder, (d) =>
      updateBookmarksInFile(d, loc.rel, (b) => {
        if (!ok(b)) {
          return b;
        }
        const next = { ...b };
        delete next.status;
        return next;
      }),
    );
  }

  private async missing(uri: vscode.Uri, loc: Located, branchCache?: Map<string, Promise<BranchState | undefined>>): Promise<void> {
    if (!(await this.presence.check(loc.folder))) {
      return;
    }
    const key = uriKey(uri);
    const found = await this.existsOnDisk(uri);
    if (found !== 'notFound') {
      const waits = this.reloadWaits.get(key) ?? 0;
      if (found === 'exists' && waits < MAX_RELOAD_WAITS) {
        this.reloadWaits.set(key, waits + 1);
        this.retryLater(uri, false);
      }
      return;
    }
    if (!(await this.presence.check(loc.folder)) || this.store.isBroken(loc.folder)) {
      return;
    }
    this.reloadWaits.delete(key);
    this.pendingReload.delete(key);
    this.pendingEditorChanges.delete(key);
    const br = await this.branchFor(uri, loc, branchCache);
    if (br === 'busy' || this.store.isBroken(loc.folder) || this.presence.isAway(loc.folder)) {
      return;
    }
    const old = this.snapshots.content(key);
    const target = old ? await this.renames.find(uri, old, (c) => this.store.bookmarksFor(c, { includeHidden: true }).length > 0) : undefined;
    if (this.store.isBroken(loc.folder) || !(await this.presence.check(loc.folder))) {
      return;
    }
    if (!target && old && (this.renameWaits.get(key) ?? 0) < 2) {
      this.renameWaits.set(key, (this.renameWaits.get(key) ?? 0) + 1);
      this.retryLater(uri, false);
      return;
    }
    this.renameWaits.delete(key);
    const toLoc = target ? this.store.locate(target) : undefined;
    if (target && toLoc && toLoc.folder.uri.toString() === loc.folder.uri.toString()) {
      this.snapshots.move(key, uriKey(target));
      await this.store.update(loc.folder, (d) => renamePath(d, loc.rel, toLoc.rel));
      this.schedule([target], 0);
      return;
    }
    const prevId = this.snapshots.branchOf(key);
    const switched = prevId !== undefined && br.id !== undefined && prevId !== br.id;
    const prevName = switched ? branchName(prevId) : undefined;
    if (prevName && old) {
      this.snapshots.saveBranch(key, prevName, old);
    }
    if (br.id !== undefined) {
      this.snapshots.setBranch(key, br.id);
    }
    await this.store.update(loc.folder, (d) =>
      updateBookmarksInFile(d, loc.rel, (b) => {
        const next: LineBookmark = { ...b };
        if (prevName) {
          const pos: BranchPosition = { line: b.line };
          if (b.status === 'lost' || b.status === 'notOnBranch') {
            pos.status = b.status;
          }
          next.positions = { ...b.positions, [prevName]: pos };
        }
        if (this.store.isVisible(loc.folder, b)) {
          next.status = switched || b.status === 'notOnBranch' ? 'notOnBranch' : 'lost';
        }
        return next;
      }),
    );
  }

  private onBranchChange(e: BranchChange): void {
    const fromName = e.from?.name;
    if (fromName && e.from) {
      const fromId = e.from.id;
      const keys = new Set<string>();
      for (const uri of this.bookmarkedUris(e.folder)) {
        const key = uriKey(uri);
        const old = this.snapshots.content(key);
        if (old && this.snapshots.branchOf(key) === fromId) {
          this.snapshots.saveBranch(key, fromName, old);
          keys.add(key);
        }
      }
      if (keys.size) {
        void this.store.update(e.folder, (d) => ({
          ...d,
          bookmarks: (d.bookmarks ?? []).map((b) => {
            if (!keys.has(uriKey(this.store.uriOf(e.folder, b.file)))) {
              return b;
            }
            const pos: BranchPosition = { line: b.line };
            if (b.status === 'lost' || b.status === 'notOnBranch') {
              pos.status = b.status;
            }
            return { ...b, positions: { ...b.positions, [fromName]: pos } };
          }),
        }));
      }
    }
    this.store.notifyChanged();
    this.checkAll();
  }

  private async write(
    loc: Located,
    results: BranchRelocateResult[],
    lines: string[],
    symbols: DetectedSymbol[],
    deferSave = false,
  ): Promise<void> {
    const byId = new Map(results.map((r) => [r.id, r]));
    await this.store.update(
      loc.folder,
      (d) =>
        updateBookmarksInFile(d, loc.rel, (b) => {
          const r = byId.get(b.id);
          if (!r) {
            return b;
          }
          const next: LineBookmark = { ...b };
          if (r.positions) {
            next.positions = r.positions;
          }
          if (!this.store.isVisible(loc.folder, b)) {
            return next;
          }
          next.line = r.line;
          if (r.status) {
            next.status = r.status;
          } else {
            delete next.status;
            const sym = findInnermost(symbols, r.line);
            next.anchor = makeAnchor(lines, r.line, sym?.path, sym?.startLine);
          }
          return next;
        }),
      deferSave ? { deferSave: true } : undefined,
    );
  }

  private trackConflictLost(key: string, lines: string[], results: BranchRelocateResult[]): void {
    const regions = conflictRegions(lines);
    const set = this.conflictLost.get(key) ?? new Set<string>();
    for (const r of results) {
      if (r.status === 'lost' && regions.some(([s, e]) => r.line >= s && r.line <= e)) {
        set.add(r.id);
      } else {
        set.delete(r.id);
      }
    }
    if (set.size) {
      this.conflictLost.set(key, set);
    } else {
      this.conflictLost.delete(key);
    }
  }

  private async symbolsOf(uri: vscode.Uri, text: string, languageId: string | undefined): Promise<DetectedSymbol[]> {
    if (!languageId) {
      return [];
    }
    try {
      const doc = openDocumentFor(uri);
      const same = doc && doc.getText() === text ? doc : undefined;
      const file = await this.service.getForSource(
        {
          uri,
          languageId,
          text,
          version: same ? `v${same.version}` : `ext:${++this.versionSeq}`,
          document: same,
        },
        { skipLsp: !same },
      );
      return file.symbols;
    } catch {
      return [];
    }
  }

  private isReload(e: vscode.TextDocumentChangeEvent): boolean {
    return !e.document.isDirty && e.reason === undefined;
  }

  private onChange(e: vscode.TextDocumentChangeEvent): void {
    if (!e.contentChanges.length || !this.has(e.document.uri)) {
      return;
    }
    const doc = e.document;
    const key = uriKey(doc.uri);
    const changes = this.toChanges(e);
    if (this.snapshots.has(key) && (this.pendingReload.has(key) || this.isReload(e))) {
      this.pendingReload.add(key);
      const entry = this.pendingEditorChanges.get(key) ?? { batches: [], useDiff: false };
      entry.batches.push({ changes, lineCount: doc.lineCount, undo: e.reason === vscode.TextDocumentChangeReason.Undo });
      if (isWholeDocumentReplace(changes, doc.lineCount) || isBlockReplace(changes)) {
        entry.useDiff = true;
      }
      this.pendingEditorChanges.set(key, entry);
      this.schedule([doc.uri]);
      return;
    }
    if (this.handlesByDiff(e, changes)) {
      void this.relocateBuffer(doc);
    }
    const old = this.snapshots.content(key);
    const next = old && updateLineHashes(old, changes, doc.lineCount, (i) => doc.lineAt(i).text);
    this.remember(doc.uri, next ?? hashText(doc.getText()));
    this.scheduleConflictCheck(doc);
  }

  private toChanges(e: vscode.TextDocumentChangeEvent): LineChange[] {
    return toLineChanges(e);
  }

  handlesByDiff(e: vscode.TextDocumentChangeEvent, changes: LineChange[]): boolean {
    const key = uriKey(e.document.uri);
    if (!this.snapshots.has(key)) {
      return false;
    }
    return (
      this.pendingReload.has(key) ||
      this.isReload(e) ||
      isWholeDocumentReplace(changes, e.document.lineCount) ||
      isBlockReplace(changes)
    );
  }

  private async relocateBuffer(doc: vscode.TextDocument): Promise<void> {
    const loc = this.store.locate(doc.uri);
    const old = this.snapshots.content(uriKey(doc.uri));
    const bookmarks = this.store.bookmarksFor(doc.uri);
    if (!loc || !old || !bookmarks.length) {
      return;
    }
    const lines = splitLines(doc.getText());
    const regions = conflictRegions(lines);
    const mode = onLineDeleteSetting(doc.uri);
    const results = new Map(relocateBookmarks(bookmarks, old, lines).map((r) => [r.id, r]));
    await this.store.update(
      loc.folder,
      (d) =>
        updateBookmarksInFile(d, loc.rel, (b) => {
          const r = results.get(b.id);
          if (!r) {
            return b;
          }
          const next: LineBookmark = { ...b, line: r.line };
          if (r.status === 'lost' && b.status === 'notOnBranch') {
            return next;
          }
          const inConflict = regions.some(([s, e]) => r.line >= s && r.line <= e);
          if (r.status === 'lost' && !inConflict) {
            if (mode === 'remove') {
              return undefined;
            }
            if (mode === 'moveToNext') {
              delete next.status;
              return next;
            }
          }
          if (r.status === 'lost') {
            next.status = 'lost';
          } else {
            delete next.status;
          }
          return next;
        }),
      { deferSave: true },
    );
  }

  private onClose(doc: vscode.TextDocument): void {
    if (!this.has(doc.uri)) {
      return;
    }
    const key = uriKey(doc.uri);
    if (!this.pendingReload.has(key)) {
      this.remember(doc.uri, hashText(doc.getText()));
    } else {
      this.pendingEditorChanges.delete(key);
    }
    this.schedule([doc.uri]);
  }

  private scheduleConflictCheck(doc: vscode.TextDocument): void {
    const key = uriKey(doc.uri);
    clearTimeout(this.conflictTimers.get(key));
    this.conflictTimers.set(
      key,
      setTimeout(() => {
        this.conflictTimers.delete(key);
        this.checkConflicts(doc);
      }, 500),
    );
  }

  private checkConflicts(doc: vscode.TextDocument): void {
    const key = uriKey(doc.uri);
    const loc = this.store.locate(doc.uri);
    if (!loc || doc.isClosed) {
      return;
    }
    const text = doc.getText();
    const hadConflicts = this.conflictLost.has(key);
    if (!hadConflicts && !text.includes('<<<<<<<')) {
      return;
    }
    const lines = splitLines(text);
    const regions = conflictRegions(lines);
    const inConflict = (line: number) => regions.some(([s, e]) => line >= s && line <= e);
    const marked = this.conflictLost.get(key) ?? new Set<string>();
    const results: BranchRelocateResult[] = [];
    for (const b of this.store.bookmarksFor(doc.uri)) {
      if (b.status !== 'lost' && b.status !== 'notOnBranch' && inConflict(b.line)) {
        marked.add(b.id);
        results.push({ id: b.id, line: b.line, status: 'lost' });
      } else if (marked.has(b.id) && b.anchor) {
        const found = relocate(lines, b.anchor, b.line);
        if (found !== undefined && !inConflict(found)) {
          marked.delete(b.id);
          results.push({ id: b.id, line: found });
        }
      }
    }
    if (marked.size) {
      this.conflictLost.set(key, marked);
    } else {
      this.conflictLost.delete(key);
    }
    if (!results.length) {
      return;
    }
    void this.symbolsOf(doc.uri, text, resolveDocumentLanguage(doc.languageId, doc.uri.path, text)).then((symbols) => {
      if (doc.getText() === text) {
        void this.write(loc, results, lines, symbols);
      }
    });
  }

  private scheduleSeed(): void {
    clearTimeout(this.seedTimer);
    this.seedTimer = setTimeout(() => {
      this.seedTimer = undefined;
      this.seed();
    }, 200);
  }

  private isBrokenKey(fileUriKey: string): boolean {
    try {
      const loc = this.store.locate(vscode.Uri.parse(fileUriKey));
      return !!loc && this.store.isBroken(loc.folder);
    } catch {
      return false;
    }
  }

  private seed(): void {
    const uris = this.bookmarkedUris();
    const keys = new Set(uris.map(uriKey));
    let removed = false;
    let deferred = false;
    for (const k of this.snapshots.keys()) {
      if (!keys.has(k)) {
        if (this.store.isSnapshotProtected(k) || this.isBrokenKey(k)) {
          deferred = true;
          continue;
        }
        this.snapshots.forget(k);
        this.conflictLost.delete(k);
        removed = true;
      }
    }
    this.deferredPrune = deferred;
    if (removed) {
      this.snapshots.persistSoon();
    }
    const toCheck = uris.filter((u) => {
      const k = uriKey(u);
      return !this.snapshots.has(k) || !this.lastBookmarked.has(k);
    });
    this.lastBookmarked = keys;
    if (toCheck.length) {
      this.schedule(toCheck, 0);
    }
  }

  private remember(uri: vscode.Uri, hashes: number[], branchId?: string): void {
    const id = branchId ?? this.branches.current(vscode.workspace.getWorkspaceFolder(uri))?.id;
    this.snapshots.remember(uriKey(uri), hashes, id);
  }
}
