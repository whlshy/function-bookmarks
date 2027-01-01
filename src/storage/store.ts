import * as fs from 'fs/promises';
import * as vscode from 'vscode';
import { FolderAwayError } from '../core/folderAway';
import { FolderPresence } from '../util/folderPresence';
import { isNotFound } from '../util/fsErrors';
import { normalizeUri, sameUri, uriKey } from '../util/uris';
import { relativeUnder } from '../util/paths';
import { SECTION, settingStorageMode, StorageMode, storageMode, WORKSPACE_STORAGE_KEY, WorkspaceStorageChoice, workspaceStorageOverride } from '../config';
import { DetectedSymbol } from '../detection/types';
import { BOOKMARKS_FILE } from './gitExclude';
import { atomicWriteFile } from '../core/atomicWrite';
import { FileLockOptions, withFileLock } from '../core/fileLock';
import { decodeStoreText, storeTextToWrite } from '../core/storeFile';
import { ensureBookmarksFileExcluded } from './gitExcludeFs';
import { LineBookmark, visibleOnBranch } from '../bookmarks/model';
import { emptyStore, hasStoreData, inBookmarkSet, joinNewToSet, MarkKey, mergeStoreData, parseStore, renamePath, serializeStore, StoreData, SymbolMark } from './marks';
import { getStoreIndex, markKeyId } from './storeIndex';
import { mergeThreeWay } from './merge3way';
import { HandledOppositeRecords, hashesOfDataMap, hashStoreData, oppositeStorageMode } from './storageMode';
import { SnapshotProtection } from './snapshotProtection';
import { collectNumbered, collectSources, collectTagColors, collectTags, FolderData } from './storeQueries';
import { UnsavedChanges } from './unsavedChanges';
import { askCopyFromOpposite, askMigration, pickStorageChoice, showStorageUnchanged, StoragePickItem, storagePickItems } from './storagePrompts';
import { symbolMarksDisplayChanged } from '../views/treeDiff';

export type { StoragePickItem };

export interface Located {
  folder: vscode.WorkspaceFolder;
  rel: string;
}

export interface BookmarkEntry {
  folder: vscode.WorkspaceFolder;
  uri: vscode.Uri;
  bookmark: LineBookmark;
}

export interface FavoriteEntry {
  folder: vscode.WorkspaceFolder;
  uri: vscode.Uri;
  mark: SymbolMark;
}

export type NumberedEntry =
  | { kind: 'line'; folder: vscode.WorkspaceFolder; uri: vscode.Uri; bookmark: LineBookmark }
  | { kind: 'symbol'; folder: vscode.WorkspaceFolder; uri: vscode.Uri; mark: SymbolMark };

export interface OppositeStorageFound {
  from: StorageMode;
  to: StorageMode;
  data: Map<string, StoreData>;
}

export interface StoreChange {
  symbolsChanged: boolean;
  symbolDisplayChanged?: boolean;
}
const ALL_CHANGED: StoreChange = { symbolsChanged: true, symbolDisplayChanged: true };

const STATE_KEY = 'marks:';
const RECENT_WRITE_TTL_MS = 5000;
const PRE_WRITE_READ_RETRIES = 5;
const PRE_WRITE_READ_DELAY_MS = 30;
const LATE_CHECK_DELAYS_MS = [500, 2000, 5000, 15000];
const SAVE_RETRY_DELAYS_MS = [1000, 2000, 5000, 10000, 30000];

export type BrokenReason = 'invalid' | 'unreadable' | 'away';

type SaveOutcome = { kind: 'done' } | { kind: 'written' } | { kind: 'retry' } | { kind: 'failed'; error: unknown };

export class MarkStore implements vscode.Disposable {
  private data = new Map<string, StoreData>();
  private broken = new Map<string, BrokenReason>();
  private recheckInFlight = new Map<string, Promise<boolean>>();
  private synced = new Map<string, { text: string | undefined; data: StoreData }>();
  private lastWrite = new Map<string, { text: string; at: number }>();
  private writeSeq = new Map<string, number>();
  private reloadGen = 0;
  private loadCount = 0;
  private readonly loaded = new Map<string, number>();
  private readonly lateChecks = new Set<NodeJS.Timeout>();
  private saveInFlight = new Map<string, Promise<void>>();
  private saveDirty = new Map<string, vscode.WorkspaceFolder>();
  private pendingSaves = new Map<string, { folder: vscode.WorkspaceFolder; timer: NodeJS.Timeout }>();
  private saveFailures = new Map<string, { count: number; warned: boolean }>();
  private disposed = false;
  private excludedChecked = new Set<string>();
  private watchers: vscode.Disposable[] = [];
  private readonly changed = new vscode.EventEmitter<StoreChange>();
  readonly onDidChange = this.changed.event;
  private readonly brokenRecovered = new vscode.EventEmitter<vscode.WorkspaceFolder>();
  readonly onDidRecoverFromBroken = this.brokenRecovered.event;
  private readonly protection = new SnapshotProtection(
    (folder) => this.hasData(folder),
    (folder) => this.presence.isAway(folder),
  );
  readonly onDidChangeSnapshotProtection = this.protection.onDidChange;
  private readonly handledOpposite: HandledOppositeRecords;
  private readonly unsaved: UnsavedChanges;
  private oppositeCheckInFlight: Promise<OppositeStorageFound | undefined> | undefined;
  private disposables: vscode.Disposable[] = [];
  private mode: StorageMode;
  private oppositePromptActive = false;
  private delayedSwitch?: { from: StorageMode; to: StorageMode; prevData: Map<string, StoreData> };
  lastStorageSwitch?: { from: StorageMode; to: StorageMode; targetHadData: boolean; prevData: Map<string, StoreData> };
  lastOppositeCheck?: OppositeStorageFound;
  suppressStoragePrompt = false;
  lockOptions?: FileLockOptions;
  saveRetryDelaysMs: readonly number[] = SAVE_RETRY_DELAYS_MS;
  lateCheckDelaysMs: readonly number[] = LATE_CHECK_DELAYS_MS;
  saveWarningCount = 0;
  readStoreFile: (file: vscode.Uri) => Promise<string> = async (file) =>
    file.scheme === 'file'
      ? fs.readFile(file.fsPath, 'utf8')
      : new TextDecoder().decode(await vscode.workspace.fs.readFile(file));
  writeStoreFile: (file: vscode.Uri, text: string) => Promise<void> = async (file, text) => {
    if (file.scheme === 'file') {
      await atomicWriteFile(file.fsPath, text);
    } else {
      await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(file, '..'));
      await vscode.workspace.fs.writeFile(file, new TextEncoder().encode(text));
    }
  };

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly presence: FolderPresence,
  ) {
    this.handledOpposite = new HandledOppositeRecords(context.workspaceState);
    this.unsaved = new UnsavedChanges(context.workspaceState);
    this.mode = this.effectiveStorageMode();
  }

  effectiveStorageMode(): StorageMode {
    return storageMode(this.context.workspaceState);
  }

  workspaceStorageOverride(): StorageMode | undefined {
    return workspaceStorageOverride(this.context.workspaceState);
  }

  isSnapshotProtected(fileUriKey: string): boolean {
    return this.protection.isProtected(fileUriKey);
  }

  async waitOppositeCheck(): Promise<void> {
    if (this.oppositeCheckInFlight) {
      await this.oppositeCheckInFlight;
    }
  }

  private sameBookmarksFile(folder: vscode.WorkspaceFolder, uri: vscode.Uri): boolean {
    const active = this.fileUri(folder);
    if (process.platform === 'win32' && active.scheme === 'file' && uri.scheme === 'file') {
      return active.fsPath.toLowerCase() === uri.fsPath.toLowerCase();
    }
    return sameUri(active, uri);
  }

  isActiveBookmarksFile(folder: vscode.WorkspaceFolder, uri: vscode.Uri): boolean {
    return this.effectiveStorageMode() === 'file' && this.sameBookmarksFile(folder, uri);
  }

  async markOppositeHandledIfMatches(
    folder: vscode.WorkspaceFolder,
    importedData: StoreData,
    sourceUri?: vscode.Uri,
  ): Promise<boolean> {
    if (this.isBroken(folder)) {
      return false;
    }
    const mode = this.effectiveStorageMode();
    const opposite = oppositeStorageMode(mode);
    const matchesOppositeFile = mode === 'workspaceState' && !!sourceUri && this.sameBookmarksFile(folder, sourceUri);
    const other = await this.readFromStorage(folder, opposite);
    if (!hasStoreData(other) && !matchesOppositeFile) {
      return false;
    }
    const otherHash = hasStoreData(other) ? hashStoreData(other!) : undefined;
    const matchesContent = !!otherHash && hashStoreData(importedData) === otherHash;
    if (!matchesContent && !matchesOppositeFile) {
      return false;
    }
    const fkey = uriKey(folder.uri);
    let handledHash = otherHash;
    if (matchesOppositeFile) {
      const merged = this.data.get(fkey) ?? emptyStore();
      if (await this.writeToStorage(folder, 'file', merged)) {
        handledHash = hashStoreData(merged);
      }
    }
    if (handledHash) {
      await this.markOppositeHandled(mode, { [fkey]: handledHash });
    }
    if (other) {
      this.protection.release(this.collectBookmarkFileKeys(new Map([[fkey, other]])));
    }
    if (this.lastOppositeCheck?.to === mode && this.lastOppositeCheck.data.has(fkey)) {
      this.lastOppositeCheck.data.delete(fkey);
      if (this.lastOppositeCheck.data.size === 0) {
        this.lastOppositeCheck = undefined;
      }
    }
    return true;
  }

  async init(): Promise<void> {
    this.mode = this.effectiveStorageMode();
    await this.reloadAll();
    this.protection.beginStartupCheck((vscode.workspace.workspaceFolders ?? []).some((f) => !this.hasData(f) && !this.isBroken(f)));
    this.disposables.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        void this.flush().then(() => this.reloadAll()).then(() => this.checkAfterFoldersChanged());
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration(`${SECTION}.storage`)) {
          void this.onStorageModeChanged();
        }
      }),
      vscode.workspace.onDidRenameFiles((e) => void this.onRename(e)),
      this.presence.onDidReturn((folder) => void this.onFolderReturned(folder)),
      vscode.window.onDidChangeWindowState((s) => {
        if (s.focused && this.mode === 'file') {
          void this.checkOnFocus();
        }
      }),
    );
  }

  storagePickItems(): StoragePickItem[] {
    return storagePickItems({ override: this.workspaceStorageOverride(), setting: settingStorageMode(), effective: this.effectiveStorageMode() });
  }

  async chooseStorage(choice?: WorkspaceStorageChoice): Promise<StorageMode | undefined> {
    const effective = this.effectiveStorageMode();
    let picked = choice;
    if (picked === undefined) {
      picked = await pickStorageChoice(this.storagePickItems(), effective);
      if (picked === undefined) {
        return undefined;
      }
    }
    const nextOverride: StorageMode | undefined = picked === 'setting' ? undefined : picked;
    await this.context.workspaceState.update(WORKSPACE_STORAGE_KEY, nextOverride);
    const prevMode = this.mode;
    await this.onStorageModeChanged();
    const nextMode = this.effectiveStorageMode();
    if (prevMode === nextMode && !this.suppressStoragePrompt) {
      showStorageUnchanged(nextOverride === undefined, nextMode);
    }
    return nextMode;
  }

  private async onStorageModeChanged(): Promise<void> {
    const nextMode = this.effectiveStorageMode();
    if (nextMode === this.mode) {
      return;
    }
    const prevMode = this.mode;
    await this.flush();
    const prevData = new Map(this.data);
    const sourceKeys = [...prevData.entries()].filter(([, d]) => hasStoreData(d)).map(([k]) => k);
    this.protection.set(sourceKeys.length ? this.collectBookmarkFileKeys(prevData) : new Set());
    this.mode = nextMode;
    await this.reloadAll();
    await this.clearHandledOpposite(nextMode);
    this.delayedSwitch = sourceKeys.length ? { from: prevMode, to: nextMode, prevData } : undefined;
    this.offerMigration();
  }

  private async checkAfterFoldersChanged(): Promise<void> {
    if (!this.offerMigration() || this.delayedSwitch) {
      await this.checkOppositeStorage();
    }
  }

  private offerMigration(): boolean {
    if (!this.delayedSwitch || this.delayedSwitch.to !== this.mode) {
      return false;
    }
    const { from, to } = this.delayedSwitch;
    const openKeys = new Set((vscode.workspace.workspaceFolders ?? []).map((f) => uriKey(f.uri)));
    const prevData = new Map([...this.delayedSwitch.prevData].filter(([k, d]) => openKeys.has(k) && hasStoreData(d)));
    const sourceKeys = [...prevData.keys()];
    if (sourceKeys.some((k) => this.broken.get(k) === 'away')) {
      return true;
    }
    this.delayedSwitch = undefined;
    if (!sourceKeys.length) {
      return false;
    }
    const targetHadData = sourceKeys.some((k) => hasStoreData(this.data.get(k)));
    this.lastStorageSwitch = { from, to, targetHadData, prevData };
    if (!this.suppressStoragePrompt) {
      void this.promptStorageMigration(from, to, prevData, targetHadData);
    }
    return true;
  }

  async migrateStorageData(prevData: Map<string, StoreData>, action: 'copy' | 'merge' | 'replace'): Promise<void> {
    const mode = this.mode;
    const opposite = oppositeStorageMode(mode);
    const handledHashes: Record<string, string> = {};
    const releaseFiles = new Set<string>();
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const fkey = uriKey(folder.uri);
      const src = prevData.get(fkey);
      if (!hasStoreData(src)) {
        continue;
      }
      await this.update(folder, (cur) => {
        if (action === 'merge') {
          return mergeStoreData(cur, src!);
        }
        if (action === 'copy' && hasStoreData(cur)) {
          return mergeStoreData(cur, src!);
        }
        return src!;
      });
      if (this.isBroken(folder)) {
        continue;
      }
      if (opposite === 'file') {
        await this.unsaved.forget(fkey);
      }
      for (const key of this.collectBookmarkFileKeys(new Map([[fkey, src!]]))) {
        releaseFiles.add(key);
      }
      const finalData = this.data.get(fkey) ?? emptyStore();
      const synced = await this.writeToStorage(folder, opposite, finalData);
      handledHashes[fkey] = synced ? hashStoreData(finalData) : hashStoreData(src!);
    }
    await this.markOppositeHandled(mode, handledHashes);
    this.protection.release(releaseFiles);
  }

  checkOppositeStorage(): Promise<OppositeStorageFound | undefined> {
    const run = this.runCheckOppositeStorage();
    this.oppositeCheckInFlight = run;
    void run.finally(() => {
      if (this.oppositeCheckInFlight === run) {
        this.oppositeCheckInFlight = undefined;
      }
    });
    return run;
  }

  private async runCheckOppositeStorage(): Promise<OppositeStorageFound | undefined> {
    const wasPending = this.protection.startupPending;
    try {
      const currentMode = this.effectiveStorageMode();
      const opposite = oppositeStorageMode(currentMode);
      const candidates = (vscode.workspace.workspaceFolders ?? []).filter((folder) => !this.hasData(folder) && !this.isBroken(folder));
      if (!candidates.length) {
        this.lastOppositeCheck = undefined;
        return undefined;
      }
      const entries = await Promise.all(
        candidates.map(async (folder) => [folder, await this.readFromStorage(folder, opposite)] as const),
      );
      if (this.effectiveStorageMode() !== currentMode) {
        return undefined;
      }
      const foundData = new Map<string, StoreData>();
      for (const [folder, other] of entries) {
        if (!hasStoreData(other) || this.hasData(folder)) {
          continue;
        }
        if (this.isOppositeSourceHandled(folder, currentMode, hashStoreData(other!))) {
          continue;
        }
        foundData.set(uriKey(folder.uri), other!);
      }
      if (!foundData.size) {
        this.lastOppositeCheck = undefined;
        return undefined;
      }
      this.protection.add(this.collectBookmarkFileKeys(foundData));
      const found: OppositeStorageFound = { from: opposite, to: currentMode, data: foundData };
      this.lastOppositeCheck = found;
      if (!this.suppressStoragePrompt && !this.oppositePromptActive) {
        void this.promptOppositeStorage(found);
      }
      return found;
    } finally {
      this.protection.finishStartupCheck(wasPending);
    }
  }

  async applyOppositeStorageChoice(found: OppositeStorageFound, choice: 'copy' | 'keep'): Promise<void> {
    if (this.effectiveStorageMode() !== found.to) {
      return;
    }
    if (choice === 'copy') {
      await this.migrateStorageData(found.data, 'copy');
    } else {
      await this.markOppositeHandled(found.to, hashesOfDataMap(found.data));
      this.protection.release(this.collectBookmarkFileKeys(found.data));
    }
    this.lastOppositeCheck = undefined;
  }

  isOppositeSourceHandled(folder: vscode.WorkspaceFolder, mode: StorageMode, sourceHash: string): boolean {
    return this.handledOpposite.isHandled(uriKey(folder.uri), mode, sourceHash);
  }

  markOppositeHandled(mode: StorageMode, hashes: Record<string, string>): Promise<void> {
    return this.handledOpposite.mark(mode, hashes);
  }

  clearHandledOpposite(mode: StorageMode, folderKeys?: string[]): Promise<void> {
    return this.handledOpposite.clear(mode, folderKeys);
  }

  private collectBookmarkFileKeys(dataMap: Map<string, StoreData>): Set<string> {
    const out = new Set<string>();
    const folders = new Map((vscode.workspace.workspaceFolders ?? []).map((f) => [uriKey(f.uri), f]));
    for (const [fkey, data] of dataMap) {
      const folder = folders.get(fkey);
      if (!folder) {
        continue;
      }
      for (const { file } of [...(data.bookmarks ?? []), ...data.symbols]) {
        out.add(uriKey(this.uriOf(folder, file)));
      }
    }
    return out;
  }

  private async promptOppositeStorage(found: OppositeStorageFound): Promise<void> {
    this.oppositePromptActive = true;
    try {
      const choice = await askCopyFromOpposite(found.from, found.to);
      if (choice) {
        await this.applyOppositeStorageChoice(found, choice);
      }
    } finally {
      this.oppositePromptActive = false;
    }
  }

  private async promptStorageMigration(
    from: StorageMode,
    to: StorageMode,
    prevData: Map<string, StoreData>,
    targetHadData: boolean,
  ): Promise<void> {
    const choice = await askMigration(from, to, targetHadData);
    if (!choice || this.effectiveStorageMode() !== to) {
      return;
    }
    if (choice === 'keep') {
      await this.markOppositeHandled(to, hashesOfDataMap(prevData));
      this.protection.release(this.collectBookmarkFileKeys(prevData));
      return;
    }
    await this.migrateStorageData(prevData, choice);
  }

  dispose(): void {
    this.disposed = true;
    void this.keepAllUnsaved();
    this.cancelLateChecks();
    for (const [key, entry] of [...this.pendingSaves.entries()]) {
      if (this.saveFailures.has(key)) {
        clearTimeout(entry.timer);
        this.pendingSaves.delete(key);
      }
    }
    this.saveFailures.clear();
    void this.flush().catch(() => undefined);
    [...this.watchers, ...this.disposables, this.changed, this.brokenRecovered, this.protection].forEach((d) => d.dispose());
  }

  locate(uri: vscode.Uri): Located | undefined {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (!folder) {
      return undefined;
    }
    const rel = relativeUnder(folder.uri.path, uri.path);
    return rel ? { folder, rel } : undefined;
  }

  uriOf(folder: vscode.WorkspaceFolder, rel: string): vscode.Uri {
    return normalizeUri(vscode.Uri.joinPath(folder.uri, ...rel.split('/')));
  }

  keyFor(uri: vscode.Uri, symbol: Pick<DetectedSymbol, 'path' | 'kind'>): (MarkKey & Located) | undefined {
    const loc = this.locate(uri);
    return loc ? { ...loc, file: loc.rel, path: symbol.path, kind: symbol.kind } : undefined;
  }

  get(uri: vscode.Uri, symbol: Pick<DetectedSymbol, 'path' | 'kind'>): SymbolMark | undefined {
    const loc = this.locate(uri);
    if (!loc) {
      return undefined;
    }
    const d = this.data.get(uriKey(loc.folder.uri));
    return d && getStoreIndex(d).symbolByKey.get(markKeyId({ file: loc.rel, path: symbol.path, kind: symbol.kind }));
  }

  allFavorites(): FavoriteEntry[] {
    const out: FavoriteEntry[] = [];
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const d = this.data.get(uriKey(folder.uri));
      if (!d) {
        continue;
      }
      for (const mark of getStoreIndex(d).favorites) {
        out.push({ folder, mark, uri: this.uriOf(folder, mark.file) });
      }
    }
    return out;
  }

  hasFavoritesIn(uri: vscode.Uri): boolean {
    const loc = this.locate(uri);
    if (!loc) {
      return false;
    }
    const d = this.data.get(uriKey(loc.folder.uri));
    return !!d && getStoreIndex(d).favoriteFiles.has(loc.rel);
  }

  hasFavoritesUnder(uri: vscode.Uri): boolean {
    const loc = this.locate(uri);
    if (loc) {
      const d = this.data.get(uriKey(loc.folder.uri));
      if (!d) {
        return false;
      }
      const idx = getStoreIndex(d);
      const rel = loc.rel.endsWith('/') ? loc.rel.slice(0, -1) : loc.rel;
      return idx.favoriteFiles.has(rel) || idx.favoriteDirs.has(rel);
    }
    const key = uriKey(uri).replace(/\/+$/, '');
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const fKey = uriKey(folder.uri);
      if (fKey === key || fKey.startsWith(`${key}/`)) {
        const d = this.data.get(fKey);
        if (d && getStoreIndex(d).favorites.length > 0) {
          return true;
        }
      }
    }
    return false;
  }

  symbolMarkFileKeys(): Set<string> {
    const out = new Set<string>();
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const d = this.data.get(uriKey(folder.uri));
      if (!d) {
        continue;
      }
      for (const rel of getStoreIndex(d).symbolsByFile.keys()) {
        out.add(uriKey(this.uriOf(folder, rel)));
      }
    }
    return out;
  }

  branchOf: (folder: vscode.WorkspaceFolder) => string | undefined = () => undefined;

  isVisible(folder: vscode.WorkspaceFolder, b: LineBookmark): boolean {
    return visibleOnBranch(b, this.branchOf(folder));
  }

  private hiddenSources = new Set<string>();
  onSourceFilterChanged: (hidden: string[]) => void = () => undefined;

  get hiddenSourceList(): string[] {
    return [...this.hiddenSources];
  }

  setHiddenSources(list: string[]): void {
    const next = new Set(list);
    if (next.size === this.hiddenSources.size && [...next].every((s) => this.hiddenSources.has(s))) {
      return;
    }
    this.hiddenSources = next;
    this.onSourceFilterChanged(this.hiddenSourceList);
    this.changed.fire({ symbolsChanged: false, symbolDisplayChanged: false });
  }

  showSources(sources: string[]): void {
    if (sources.some((s) => this.hiddenSources.has(s))) {
      this.setHiddenSources(this.hiddenSourceList.filter((s) => !sources.includes(s)));
    }
  }

  shownBySource(b: { source?: { author: string } }): boolean {
    return !this.hiddenSources.has(b.source?.author ?? '');
  }

  get favoritesShown(): boolean {
    return !this.hiddenSources.has('');
  }

  private bookmarkSet: string | undefined;
  onBookmarkSetChanged: (set: string | undefined) => void = () => undefined;

  get activeSet(): string | undefined {
    return this.bookmarkSet;
  }

  setActiveSet(set: string | undefined): void {
    const next = set || undefined;
    if (next === this.bookmarkSet) {
      return;
    }
    this.bookmarkSet = next;
    this.onBookmarkSetChanged(next);
    this.changed.fire({ symbolsChanged: false, symbolDisplayChanged: true });
  }

  inActiveSet(b: { tags?: string[] }): boolean {
    return inBookmarkSet(b.tags, this.bookmarkSet);
  }

  favoriteShown(mark: { favorite?: boolean; tags?: string[] } | undefined): boolean {
    return !!mark?.favorite && this.favoritesShown && this.inActiveSet(mark);
  }

  isPresent(folder: vscode.WorkspaceFolder, b: LineBookmark): boolean {
    return this.isVisible(folder, b) && b.status !== 'notOnBranch';
  }

  isShown(folder: vscode.WorkspaceFolder, b: LineBookmark): boolean {
    return this.isPresent(folder, b) && this.shownBySource(b) && this.inActiveSet(b);
  }

  shownBookmarksFor(uri: vscode.Uri): LineBookmark[] {
    const loc = this.locate(uri);
    return loc ? this.bookmarksFor(uri).filter((b) => this.isShown(loc.folder, b)) : [];
  }

  shownBookmarks(options: { includeNotOnBranch?: boolean } = {}): BookmarkEntry[] {
    return this.allBookmarks().filter(
      (e) =>
        this.shownBySource(e.bookmark) &&
        this.inActiveSet(e.bookmark) &&
        (options.includeNotOnBranch || e.bookmark.status !== 'notOnBranch'),
    );
  }

  sources(): string[] {
    return collectSources(this.data.values());
  }

  allTags(): string[] {
    return collectTags(this.allBookmarks(), this.allFavorites());
  }

  tagColors(): Map<string, string> {
    return collectTagColors(this.folderData());
  }

  numbered(): Map<number, NumberedEntry> {
    return collectNumbered(this.folderData(), (folder, rel) => this.uriOf(folder, rel));
  }

  private folderData(): FolderData[] {
    return (vscode.workspace.workspaceFolders ?? []).map((folder) => ({ folder, data: this.data.get(uriKey(folder.uri)) }));
  }

  notifyChanged(): void {
    this.changed.fire(ALL_CHANGED);
  }

  allBookmarks(options: { includeHidden?: boolean } = {}): BookmarkEntry[] {
    const out: BookmarkEntry[] = [];
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      for (const bookmark of this.data.get(uriKey(folder.uri))?.bookmarks ?? []) {
        if (!options.includeHidden && !this.isVisible(folder, bookmark)) {
          continue;
        }
        out.push({ folder, bookmark, uri: this.uriOf(folder, bookmark.file) });
      }
    }
    return out;
  }

  hasSymbolMarks(uri: vscode.Uri): boolean {
    const loc = this.locate(uri);
    if (!loc) {
      return false;
    }
    const d = this.data.get(uriKey(loc.folder.uri));
    return !!d && getStoreIndex(d).symbolsByFile.has(loc.rel);
  }

  hasData(folder: vscode.WorkspaceFolder): boolean {
    const d = this.data.get(uriKey(folder.uri));
    return !!d && (d.symbols.length > 0 || (d.bookmarks ?? []).length > 0 || Object.keys(d.tagColors ?? {}).length > 0);
  }

  hasTagColor(folder: vscode.WorkspaceFolder, tag: string): boolean {
    const tc = this.data.get(uriKey(folder.uri))?.tagColors;
    return !!tc && Object.prototype.hasOwnProperty.call(tc, tag);
  }

  bookmarksFor(uri: vscode.Uri, options: { includeHidden?: boolean } = {}): LineBookmark[] {
    const loc = this.locate(uri);
    if (!loc) {
      return [];
    }
    const d = this.data.get(uriKey(loc.folder.uri));
    if (!d) {
      return [];
    }
    const list = getStoreIndex(d).bookmarksByFile.get(loc.rel);
    if (!list) {
      return [];
    }
    return options.includeHidden ? [...list] : list.filter((b) => this.isVisible(loc.folder, b));
  }

  isBroken(folder: vscode.WorkspaceFolder): boolean {
    return this.broken.has(uriKey(folder.uri));
  }

  brokenReason(folder: vscode.WorkspaceFolder): BrokenReason | undefined {
    return this.broken.get(uriKey(folder.uri));
  }

  private brokenMessage(reason: BrokenReason): string {
    if (reason === 'away') {
      return vscode.l10n.t("Can't reach the project folder. Bookmarks will be updated once it is available again.");
    }
    return reason === 'unreadable'
      ? vscode.l10n.t("Couldn't read {0}. Bookmarks won't be saved until it can be read.", BOOKMARKS_FILE)
      : vscode.l10n.t('{0} is not valid JSON. Fix or delete it before making changes.', BOOKMARKS_FILE);
  }

  showBrokenError(folder: vscode.WorkspaceFolder): void {
    const reason = this.broken.get(uriKey(folder.uri));
    if (reason) {
      void vscode.window.showErrorMessage(this.brokenMessage(reason));
    }
  }

  ensureWritable(folder: vscode.WorkspaceFolder): Promise<boolean> {
    const key = uriKey(folder.uri);
    if (!this.broken.has(key)) {
      return Promise.resolve(true);
    }
    const existing = this.recheckInFlight.get(key);
    if (existing) {
      return existing;
    }
    const task = (async () => {
      if (this.presence.isAway(folder) && !(await this.presence.check(folder))) {
        return false;
      }
      const changed = await this.load(folder, false, this.reloadGen, true);
      if (changed) {
        this.changed.fire(ALL_CHANGED);
      }
      return !this.broken.has(key);
    })().finally(() => {
      if (this.recheckInFlight.get(key) === task) {
        this.recheckInFlight.delete(key);
      }
    });
    this.recheckInFlight.set(key, task);
    return task;
  }

  async recheckBroken(): Promise<void> {
    if (this.mode !== 'file' || this.broken.size === 0) {
      return;
    }
    const targets = (vscode.workspace.workspaceFolders ?? []).filter((f) => this.broken.has(uriKey(f.uri)));
    if (!targets.length) {
      return;
    }
    await Promise.all(targets.map((f) => this.ensureWritable(f)));
  }

  async checkOnFocus(): Promise<void> {
    if (this.mode !== 'file') {
      return;
    }
    const folders = vscode.workspace.workspaceFolders ?? [];
    await Promise.all(folders.map((folder) => this.checkFolderOnFocus(folder)));
  }

  private async onFolderReturned(folder: vscode.WorkspaceFolder): Promise<void> {
    if (this.disposed) {
      return;
    }
    const key = uriKey(folder.uri);
    if (this.mode === 'file' && (this.pendingSaves.has(key) || this.saveInFlight.has(key))) {
      this.cancelScheduledSave(key);
      await this.enqueueSave(folder);
      return;
    }
    await this.protection.whileReturning(folder, async () => {
      if (this.mode === 'file') {
        await this.checkFolderOnFocus(folder);
      }
      if (!this.offerMigration() && !this.hasData(folder) && !this.isBroken(folder)) {
        await this.checkOppositeStorage();
      }
    });
  }

  private async checkFolderOnFocus(folder: vscode.WorkspaceFolder): Promise<void> {
    const key = uriKey(folder.uri);
    if (this.broken.has(key)) {
      await this.ensureWritable(folder);
      return;
    }
    if (this.saveInFlight.has(key) || this.pendingSaves.has(key) || this.presence.isAway(folder)) {
      return;
    }
    const expectedGen = this.reloadGen;
    const seqBefore = this.writeSeq.get(key) ?? 0;
    let diskText: string | undefined;
    try {
      diskText = await this.readFromFolder(folder);
    } catch (err) {
      if (isNotFound(err)) {
        diskText = undefined;
      } else {
        return;
      }
    }
    if (
      this.disposed ||
      this.mode !== 'file' ||
      this.reloadGen !== expectedGen ||
      this.saveInFlight.has(key) ||
      this.pendingSaves.has(key) ||
      (this.writeSeq.get(key) ?? 0) !== seqBefore
    ) {
      return;
    }
    const sync = this.synced.get(key);
    if ((sync === undefined && diskText === undefined) || (sync !== undefined && diskText === sync.text)) {
      return;
    }
    const changed = await this.load(folder, false, expectedGen);
    if (changed) {
      this.changed.fire(ALL_CHANGED);
    }
  }

  async update(
    folder: vscode.WorkspaceFolder,
    fn: (data: StoreData) => StoreData,
    options: { deferSave?: boolean; joinSet?: boolean } = {},
  ): Promise<boolean> {
    const key = uriKey(folder.uri);
    if (this.broken.has(key) && !(await this.ensureWritable(folder))) {
      this.showBrokenError(folder);
      return false;
    }
    const before = this.data.get(key) ?? emptyStore();
    const changedData = fn(before);
    const after = options.joinSet ? joinNewToSet(before, changedData, this.bookmarkSet) : changedData;
    if (after === before) {
      return false;
    }
    this.data.set(key, after);
    if (options.deferSave) {
      this.scheduleSave(folder);
    } else {
      this.cancelScheduledSave(key);
      await this.enqueueSave(folder);
      if (this.broken.has(key)) {
        if (this.data.get(key) === after) {
          this.data.set(key, before);
        }
        return false;
      }
    }
    const symbolsChanged = after.symbols !== before.symbols;
    const symbolDisplayChanged = symbolsChanged && symbolMarksDisplayChanged(before.symbols, after.symbols, this.bookmarkSet);
    this.changed.fire({ symbolsChanged, symbolDisplayChanged });
    return true;
  }

  private scheduleSave(folder: vscode.WorkspaceFolder, delayMs = 800): void {
    if (this.disposed) {
      return;
    }
    const key = uriKey(folder.uri);
    this.cancelScheduledSave(key);
    const timer = setTimeout(() => {
      this.pendingSaves.delete(key);
      if (!this.disposed && this.data.has(key)) {
        void this.enqueueSave(folder);
      }
    }, delayMs);
    this.pendingSaves.set(key, { folder, timer });
  }

  private cancelScheduledSave(key: string): void {
    const entry = this.pendingSaves.get(key);
    if (entry) {
      clearTimeout(entry.timer);
      this.pendingSaves.delete(key);
    }
  }

  private formatSaveError(err: unknown): string {
    const code = (err as { code?: unknown } | null | undefined)?.code;
    if (typeof code === 'string' && code) {
      return code;
    }
    if (err instanceof Error && err.message) {
      return err.message;
    }
    return String(err);
  }

  private async keepUnsaved(key: string): Promise<void> {
    const mine = this.data.get(key);
    const base = this.synced.get(key)?.data;
    if (this.mode === 'file' && mine && mine !== base) {
      await this.unsaved.keep(key, base, mine);
    }
  }

  private async keepAllUnsaved(): Promise<void> {
    const keys = new Set([...this.saveFailures.keys(), ...this.saveInFlight.keys(), ...this.pendingSaves.keys()]);
    await Promise.all([...keys].map((key) => this.keepUnsaved(key)));
  }

  async saveBeforeClosing(): Promise<void> {
    await this.keepAllUnsaved();
    await this.flush();
  }

  private async handleSaveFailure(folder: vscode.WorkspaceFolder, expectedGen: number, err: unknown): Promise<void> {
    if (this.reloadGen !== expectedGen) {
      return;
    }
    const key = uriKey(folder.uri);
    const keeping = this.keepUnsaved(key);
    if (this.disposed) {
      await keeping;
      return;
    }
    const state = this.saveFailures.get(key) ?? { count: 0, warned: false };
    const delays = this.saveRetryDelaysMs;
    const delay = delays.length ? delays[Math.min(state.count, delays.length - 1)] : 30000;
    state.count++;
    if (!state.warned && !(err instanceof FolderAwayError)) {
      state.warned = true;
      this.saveWarningCount++;
      void vscode.window.showWarningMessage(
        vscode.l10n.t("Couldn't save bookmarks ({0}). Will retry automatically.", this.formatSaveError(err)),
      );
    }
    this.saveFailures.set(key, state);
    this.scheduleSave(folder, delay);
    await keeping;
  }

  private enqueueSave(folder: vscode.WorkspaceFolder): Promise<void> {
    const key = uriKey(folder.uri);
    this.saveDirty.set(key, folder);
    const existing = this.saveInFlight.get(key);
    if (existing) {
      return existing;
    }
    const loop = (async () => {
      while (this.saveDirty.has(key)) {
        const target = this.saveDirty.get(key)!;
        this.saveDirty.delete(key);
        const latest = this.data.get(key);
        if (latest) {
          await this.writeNow(target, latest);
        }
      }
    })().finally(() => {
      if (this.saveInFlight.get(key) === loop) {
        this.saveInFlight.delete(key);
      }
    });
    this.saveInFlight.set(key, loop);
    return loop;
  }

  async flush(): Promise<void> {
    const pending = [...this.pendingSaves.entries()];
    this.pendingSaves.clear();
    for (const [key, entry] of pending) {
      clearTimeout(entry.timer);
      if (this.data.has(key)) {
        void this.enqueueSave(entry.folder);
      }
    }
    while (this.saveInFlight.size) {
      await Promise.allSettled([...this.saveInFlight.values()]);
    }
  }

  private readFromFolder(folder: vscode.WorkspaceFolder): Promise<string> {
    return this.presence.read(folder, () => this.readStoreFile(this.fileUri(folder)));
  }

  private fileUri(folder: vscode.WorkspaceFolder): vscode.Uri {
    return vscode.Uri.joinPath(folder.uri, ...BOOKMARKS_FILE.split('/'));
  }

  async readFromStorage(folder: vscode.WorkspaceFolder, targetMode: StorageMode): Promise<StoreData | undefined> {
    const key = uriKey(folder.uri);
    if (targetMode === 'workspaceState') {
      const raw = this.context.workspaceState.get<string>(STATE_KEY + key);
      return raw ? parseStore(raw) : undefined;
    }
    const file = this.fileUri(folder);
    try {
      const text = await this.presence.read(folder, async () =>
        file.scheme === 'file' ? fs.readFile(file.fsPath, 'utf8') : new TextDecoder().decode(await vscode.workspace.fs.readFile(file)),
      );
      return text.trim() ? parseStore(text) : undefined;
    } catch {
      return undefined;
    }
  }

  private async writeToStorage(folder: vscode.WorkspaceFolder, targetMode: StorageMode, data: StoreData): Promise<boolean> {
    const key = uriKey(folder.uri);
    try {
      if (targetMode === 'workspaceState') {
        const text = serializeStore(data);
        const prev = this.context.workspaceState.get<string>(STATE_KEY + key);
        if (prev !== text) {
          await this.context.workspaceState.update(STATE_KEY + key, text);
        }
        return true;
      }
      const file = this.fileUri(folder);
      let existingText: string;
      try {
        existingText =
          file.scheme === 'file'
            ? await fs.readFile(file.fsPath, 'utf8')
            : new TextDecoder().decode(await vscode.workspace.fs.readFile(file));
      } catch (err) {
        if (isNotFound(err)) {
          return false;
        }
        throw err;
      }
      if (decodeStoreText(existingText).kind === 'broken') {
        return false;
      }
      const text = storeTextToWrite(data, true);
      if (text === undefined) {
        return false;
      }
      if (existingText === text) {
        return true;
      }
      if (this.mode === 'file') {
        this.writeSeq.set(key, (this.writeSeq.get(key) ?? 0) + 1);
        this.lastWrite.set(key, { text, at: Date.now() });
      }
      try {
        if (file.scheme === 'file') {
          await atomicWriteFile(file.fsPath, text);
        } else {
          await vscode.workspace.fs.writeFile(file, new TextEncoder().encode(text));
        }
      } catch (err) {
        if (this.mode === 'file') {
          this.lastWrite.delete(key);
        }
        throw err;
      } finally {
        if (this.mode === 'file') {
          this.writeSeq.set(key, (this.writeSeq.get(key) ?? 0) + 1);
        }
      }
      return true;
    } catch (err) {
      console.error(`[function-bookmarks] 同步書籤到另一端存放位置（${targetMode}）失敗：`, err);
      return false;
    }
  }

  private async reloadAll(): Promise<void> {
    const gen = ++this.reloadGen;
    this.watchers.forEach((w) => w.dispose());
    this.watchers = [];
    [...this.pendingSaves.keys()].forEach((key) => this.cancelScheduledSave(key));
    this.cancelLateChecks();
    this.data.clear();
    this.broken.clear();
    this.recheckInFlight.clear();
    this.synced.clear();
    this.lastWrite.clear();
    this.saveFailures.clear();
    const mode = this.mode;
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      await this.load(folder, true, gen);
      if (this.reloadGen !== gen) {
        return;
      }
      if (mode === 'file') {
        const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, BOOKMARKS_FILE));
        const reload = () => {
          if (this.mode !== 'file' || this.reloadGen !== gen) {
            return;
          }
          void this.load(folder, false, gen).then((changed) => changed && this.changed.fire(ALL_CHANGED));
        };
        w.onDidChange(reload);
        w.onDidCreate(reload);
        w.onDidDelete(reload);
        const settings = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, BOOKMARKS_FILE.split('/')[0]), false, true, true);
        settings.onDidCreate(() => this.checkLater(folder, gen));
        this.watchers.push(w, settings);
        this.checkLater(folder, gen);
      }
    }
    this.changed.fire(ALL_CHANGED);
  }

  private checkLater(folder: vscode.WorkspaceFolder, gen: number): void {
    for (const delay of this.lateCheckDelaysMs) {
      const timer = setTimeout(() => {
        this.lateChecks.delete(timer);
        if (this.reloadGen === gen && this.mode === 'file') {
          void this.checkFolderOnFocus(folder);
        }
      }, delay);
      this.lateChecks.add(timer);
    }
  }

  private cancelLateChecks(): void {
    this.lateChecks.forEach((timer) => clearTimeout(timer));
    this.lateChecks.clear();
  }

  private isRecentSelfWrite(key: string, text: string | undefined): boolean {
    if (text === undefined) {
      return false;
    }
    const recent = this.lastWrite.get(key);
    if (!recent) {
      return false;
    }
    if (Date.now() - recent.at > RECENT_WRITE_TTL_MS) {
      this.lastWrite.delete(key);
      return false;
    }
    return recent.text === text;
  }

  private async load(folder: vscode.WorkspaceFolder, force = false, expectedGen = this.reloadGen, silent = false): Promise<boolean> {
    const key = uriKey(folder.uri);
    if (this.mode === 'workspaceState') {
      const raw = this.context.workspaceState.get<string>(STATE_KEY + key);
      this.data.set(key, (raw && parseStore(raw)) || emptyStore());
      return true;
    }
    const order = ++this.loadCount;
    const seqBefore = this.writeSeq.get(key) ?? 0;
    let text: string | undefined;
    let readErr: unknown;
    try {
      text = await this.readFromFolder(folder);
    } catch (err) {
      if (isNotFound(err)) {
        text = undefined;
      } else {
        readErr = err;
      }
    }
    if (this.reloadGen !== expectedGen || (this.loaded.get(key) ?? 0) > order) {
      return false;
    }
    this.loaded.set(key, order);
    if (!force && this.mode !== 'file') {
      return false;
    }
    const busy = this.saveInFlight.has(key) || this.pendingSaves.has(key) || (this.writeSeq.get(key) ?? 0) !== seqBefore;
    if (!force && busy) {
      if (!this.broken.has(key) && !this.saveFailures.has(key) && readErr === undefined && !this.isRecentSelfWrite(key, text)) {
        const sync = this.synced.get(key);
        if (sync === undefined || text !== sync.text) {
          this.cancelScheduledSave(key);
          void this.enqueueSave(folder).catch(() => undefined);
        }
      }
      return false;
    }
    if (readErr !== undefined) {
      const isAway = readErr instanceof FolderAwayError;
      if (!this.data.has(key) || (isAway && this.broken.has(key))) {
        this.lastWrite.delete(key);
        const prev = this.broken.get(key);
        this.broken.set(key, isAway ? 'away' : 'unreadable');
        if (prev !== 'unreadable' && !isAway && !silent) {
          void vscode.window.showWarningMessage(this.brokenMessage('unreadable'));
        }
      }
      return false;
    }
    if (!force && !this.broken.has(key) && this.isRecentSelfWrite(key, text)) {
      return false;
    }
    this.lastWrite.delete(key);
    const decoded = decodeStoreText(text);
    if (decoded.kind === 'empty') {
      this.accept(folder, text, decoded.data);
      return true;
    }
    if (decoded.kind === 'broken') {
      const prev = this.broken.get(key);
      this.broken.set(key, 'invalid');
      if (prev !== 'invalid' && !silent) {
        void vscode.window.showWarningMessage(this.brokenMessage('invalid'));
      }
      return false;
    }
    this.accept(folder, text, decoded.data);
    return true;
  }

  private accept(folder: vscode.WorkspaceFolder, text: string | undefined, disk: StoreData): void {
    const key = uriKey(folder.uri);
    const recovered = this.broken.delete(key);
    const data = this.unsaved.mergedInto(key, disk);
    this.data.set(key, data);
    this.synced.set(key, { text, data: disk });
    if (data === disk) {
      void this.unsaved.forget(key);
    } else {
      this.scheduleSave(folder);
    }
    if (recovered) {
      this.brokenRecovered.fire(folder);
    }
  }

  private async writeNow(folder: vscode.WorkspaceFolder, data: StoreData): Promise<void> {
    const expectedGen = this.reloadGen;
    if (this.mode === 'workspaceState') {
      await this.writeToWorkspaceState(folder, data, expectedGen);
      return;
    }
    if (this.presence.isAway(folder)) {
      await this.handleSaveFailure(folder, expectedGen, new FolderAwayError());
      return;
    }
    const file = this.fileUri(folder);
    for (let attempt = 0; ; attempt++) {
      const save = () => this.mergeAndWrite(folder, data, expectedGen, attempt < PRE_WRITE_READ_RETRIES);
      const outcome = file.scheme === 'file' ? await withFileLock(file.fsPath, save, { onTimeout: 'proceed', ...this.lockOptions }) : await save();
      if (outcome.kind === 'written') {
        await this.excludeFromGitOnce(folder);
        return;
      }
      if (outcome.kind === 'done' || !this.isCurrentFileSave(expectedGen)) {
        return;
      }
      if (outcome.kind === 'failed') {
        const isPresent = await this.presence.check(folder);
        await this.handleSaveFailure(folder, expectedGen, isPresent ? outcome.error : new FolderAwayError());
        return;
      }
      await new Promise((r) => setTimeout(r, PRE_WRITE_READ_DELAY_MS));
      if (!this.isCurrentFileSave(expectedGen)) {
        return;
      }
    }
  }

  private isCurrentFileSave(expectedGen: number): boolean {
    return this.reloadGen === expectedGen && this.mode === 'file';
  }

  private async writeToWorkspaceState(folder: vscode.WorkspaceFolder, data: StoreData, expectedGen: number): Promise<void> {
    const key = uriKey(folder.uri);
    try {
      await this.context.workspaceState.update(STATE_KEY + key, serializeStore(data));
      this.saveFailures.delete(key);
    } catch (err) {
      await this.handleSaveFailure(folder, expectedGen, err);
    }
  }

  private async mergeAndWrite(folder: vscode.WorkspaceFolder, data: StoreData, expectedGen: number, mayRetry: boolean): Promise<SaveOutcome> {
    if (!this.isCurrentFileSave(expectedGen)) {
      return { kind: 'done' };
    }
    const key = uriKey(folder.uri);
    const file = this.fileUri(folder);
    let diskText: string | undefined;
    try {
      diskText = await this.readFromFolder(folder);
    } catch (error) {
      if (!isNotFound(error)) {
        return { kind: 'failed', error };
      }
    }
    if (!this.isCurrentFileSave(expectedGen)) {
      return { kind: 'done' };
    }
    const disk = decodeStoreText(diskText);
    if (diskText !== undefined && disk.kind !== 'ok' && mayRetry) {
      return { kind: 'retry' };
    }
    const sync = this.synced.get(key);
    const changedOutside = sync === undefined || diskText !== sync.text;
    let toWrite = this.data.get(key) ?? data;
    let outText: string | undefined;
    if (changedOutside) {
      if (disk.kind === 'broken') {
        this.stopSavingBrokenFile(key);
        return { kind: 'done' };
      }
      toWrite = mergeThreeWay(sync?.data ?? emptyStore(), toWrite, disk.data);
      this.data.set(key, toWrite);
      this.synced.set(key, { text: diskText, data: disk.data });
      if (toWrite === disk.data) {
        this.lastWrite.delete(key);
        outText = diskText;
      } else {
        outText = storeTextToWrite(toWrite, diskText !== undefined);
      }
    } else {
      outText = storeTextToWrite(toWrite, diskText !== undefined);
    }
    if (outText === undefined || outText === diskText) {
      this.finishSave(key, outText, toWrite, changedOutside);
      return { kind: 'done' };
    }
    const bumpSeq = () => this.writeSeq.set(key, (this.writeSeq.get(key) ?? 0) + 1);
    bumpSeq();
    this.lastWrite.set(key, { text: outText, at: Date.now() });
    try {
      await this.writeStoreFile(file, outText);
    } catch (error) {
      this.lastWrite.delete(key);
      if (changedOutside) {
        this.changed.fire(ALL_CHANGED);
      }
      return { kind: 'failed', error };
    } finally {
      bumpSeq();
    }
    this.finishSave(key, outText, toWrite, changedOutside);
    return { kind: 'written' };
  }

  private stopSavingBrokenFile(key: string): void {
    this.lastWrite.delete(key);
    this.saveDirty.delete(key);
    this.cancelScheduledSave(key);
    this.saveFailures.delete(key);
    const before = this.broken.get(key);
    this.broken.set(key, 'invalid');
    if (before !== 'invalid') {
      void vscode.window.showWarningMessage(this.brokenMessage('invalid'));
    }
  }

  private finishSave(key: string, text: string | undefined, data: StoreData, changedOutside: boolean): void {
    this.synced.set(key, { text, data });
    this.saveFailures.delete(key);
    void this.unsaved.forget(key);
    if (this.data.get(key) === data) {
      this.cancelScheduledSave(key);
    }
    if (changedOutside) {
      this.changed.fire(ALL_CHANGED);
    }
  }

  private async excludeFromGitOnce(folder: vscode.WorkspaceFolder): Promise<void> {
    const key = uriKey(folder.uri);
    if (!this.excludedChecked.has(key)) {
      this.excludedChecked.add(key);
      await ensureBookmarksFileExcluded(folder.uri).catch(() => this.excludedChecked.delete(key));
    }
  }

  private async onRename(e: vscode.FileRenameEvent): Promise<void> {
    for (const { oldUri, newUri } of e.files) {
      const from = this.locate(oldUri);
      const to = this.locate(newUri);
      if (!from || !to || !sameUri(from.folder.uri, to.folder.uri)) {
        continue;
      }
      await this.update(from.folder, (d) => renamePath(d, from.rel, to.rel));
    }
  }
}
