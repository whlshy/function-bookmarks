import * as fs from 'fs/promises';
import * as vscode from 'vscode';
import { isNotFound } from '../util/fsErrors';
import { normalizeUri, sameUri, uriKey } from '../util/uris';
import { relativeUnder } from '../util/paths';
import { SECTION, settingStorageMode, StorageMode, storageMode, WORKSPACE_STORAGE_KEY, WorkspaceStorageChoice, workspaceStorageOverride } from '../config';
import { DetectedSymbol } from '../detection/types';
import { BOOKMARKS_FILE } from './gitExclude';
import { atomicWriteFile } from '../core/atomicWrite';
import { decodeStoreText, storeTextToWrite } from '../core/storeFile';
import { ensureBookmarksFileExcluded } from './gitExcludeFs';
import { LineBookmark, visibleOnBranch } from '../bookmarks/model';
import { emptyStore, favorites, findMark, hasStoreData, inBookmarkSet, joinNewToSet, MarkKey, mergeStoreData, parseStore, renamePath, serializeStore, StoreData, SymbolMark } from './marks';
import { mergeThreeWay } from './merge3way';
import { HandledOppositeRecords, hashesOfDataMap, hashStoreData, oppositeStorageMode } from './storageMode';
import { SnapshotProtection } from './snapshotProtection';
import { collectNumbered, collectSources, collectTagColors, collectTags, FolderData } from './storeQueries';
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

export type BrokenReason = 'invalid' | 'unreadable';

export class MarkStore implements vscode.Disposable {
  private data = new Map<string, StoreData>();
  private broken = new Map<string, BrokenReason>();
  private recheckInFlight = new Map<string, Promise<boolean>>();
  private synced = new Map<string, { text: string | undefined; data: StoreData }>();
  private lastWrite = new Map<string, { text: string; at: number }>();
  private writeSeq = new Map<string, number>();
  private reloadGen = 0;
  private saveInFlight = new Map<string, Promise<void>>();
  private saveDirty = new Map<string, vscode.WorkspaceFolder>();
  private pendingSaves = new Map<string, { folder: vscode.WorkspaceFolder; timer: NodeJS.Timeout }>();
  private disposed = false;
  private excludedChecked = new Set<string>();
  private watchers: vscode.Disposable[] = [];
  private readonly changed = new vscode.EventEmitter<StoreChange>();
  readonly onDidChange = this.changed.event;
  private readonly protection = new SnapshotProtection((folder) => this.hasData(folder));
  readonly onDidChangeSnapshotProtection = this.protection.onDidChange;
  private readonly handledOpposite: HandledOppositeRecords;
  private oppositeCheckInFlight: Promise<OppositeStorageFound | undefined> | undefined;
  private disposables: vscode.Disposable[] = [];
  private mode: StorageMode;
  private oppositePromptActive = false;
  lastStorageSwitch?: { from: StorageMode; to: StorageMode; targetHadData: boolean; prevData: Map<string, StoreData> };
  lastOppositeCheck?: OppositeStorageFound;
  suppressStoragePrompt = false;
  readStoreFile: (file: vscode.Uri) => Promise<string> = async (file) =>
    file.scheme === 'file'
      ? fs.readFile(file.fsPath, 'utf8')
      : new TextDecoder().decode(await vscode.workspace.fs.readFile(file));

  constructor(private readonly context: vscode.ExtensionContext) {
    this.handledOpposite = new HandledOppositeRecords(context.workspaceState);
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
        void this.flush().then(() => this.reloadAll()).then(() => this.checkOppositeStorage());
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration(`${SECTION}.storage`)) {
          void this.onStorageModeChanged();
        }
      }),
      vscode.workspace.onDidRenameFiles((e) => void this.onRename(e)),
      vscode.window.onDidChangeWindowState((s) => {
        if (s.focused && this.mode === 'file' && this.broken.size > 0) {
          void this.recheckBroken();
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
    if (!sourceKeys.length) {
      return;
    }
    const targetHadData = sourceKeys.some((k) => hasStoreData(this.data.get(k)));
    this.lastStorageSwitch = { from: prevMode, to: nextMode, targetHadData, prevData };
    if (!this.suppressStoragePrompt) {
      void this.promptStorageMigration(prevMode, nextMode, prevData, targetHadData);
    }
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
      for (const b of src!.bookmarks ?? []) {
        releaseFiles.add(uriKey(this.uriOf(folder, b.file)));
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
      for (const b of data.bookmarks ?? []) {
        out.add(uriKey(this.uriOf(folder, b.file)));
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
    void this.flush().catch(() => undefined);
    [...this.watchers, ...this.disposables, this.changed, this.protection].forEach((d) => d.dispose());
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
    const k = this.keyFor(uri, symbol);
    return k ? findMark(this.data.get(uriKey(k.folder.uri)) ?? emptyStore(), k) : undefined;
  }

  allFavorites(): FavoriteEntry[] {
    const out: FavoriteEntry[] = [];
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      for (const mark of favorites(this.data.get(uriKey(folder.uri)) ?? emptyStore())) {
        out.push({ folder, mark, uri: this.uriOf(folder, mark.file) });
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
    return !!loc && (this.data.get(uriKey(loc.folder.uri))?.symbols ?? []).some((m) => m.file === loc.rel);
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
    return (this.data.get(uriKey(loc.folder.uri))?.bookmarks ?? [])
      .filter((b) => b.file === loc.rel && (options.includeHidden || this.isVisible(loc.folder, b)))
      .sort((a, b) => a.line - b.line);
  }

  isBroken(folder: vscode.WorkspaceFolder): boolean {
    return this.broken.has(uriKey(folder.uri));
  }

  brokenReason(folder: vscode.WorkspaceFolder): BrokenReason | undefined {
    return this.broken.get(uriKey(folder.uri));
  }

  private brokenMessage(reason: BrokenReason): string {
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

  private scheduleSave(folder: vscode.WorkspaceFolder): void {
    const key = uriKey(folder.uri);
    this.cancelScheduledSave(key);
    const timer = setTimeout(() => {
      this.pendingSaves.delete(key);
      if (this.data.has(key)) {
        void this.enqueueSave(folder).catch(() => undefined);
      }
    }, 800);
    this.pendingSaves.set(key, { folder, timer });
  }

  private cancelScheduledSave(key: string): void {
    const entry = this.pendingSaves.get(key);
    if (entry) {
      clearTimeout(entry.timer);
      this.pendingSaves.delete(key);
    }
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
      await Promise.all([...this.saveInFlight.values()]);
    }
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
      const text =
        file.scheme === 'file'
          ? await fs.readFile(file.fsPath, 'utf8')
          : new TextDecoder().decode(await vscode.workspace.fs.readFile(file));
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
    this.data.clear();
    this.broken.clear();
    this.recheckInFlight.clear();
    this.synced.clear();
    this.lastWrite.clear();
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
        this.watchers.push(w);
      }
    }
    this.changed.fire(ALL_CHANGED);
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
    const seqBefore = this.writeSeq.get(key) ?? 0;
    let text: string | undefined;
    let readErr: unknown;
    const file = this.fileUri(folder);
    try {
      text = await this.readStoreFile(file);
    } catch (err) {
      if (isNotFound(err)) {
        text = undefined;
      } else {
        readErr = err;
      }
    }
    if (this.reloadGen !== expectedGen) {
      return false;
    }
    if (!force && this.mode !== 'file') {
      return false;
    }
    const busy = this.saveInFlight.has(key) || this.pendingSaves.has(key) || (this.writeSeq.get(key) ?? 0) !== seqBefore;
    if (!force && busy) {
      if (!this.broken.has(key) && readErr === undefined && !this.isRecentSelfWrite(key, text)) {
        const sync = this.synced.get(key);
        if (sync === undefined || text !== sync.text) {
          this.cancelScheduledSave(key);
          void this.enqueueSave(folder).catch(() => undefined);
        }
      }
      return false;
    }
    if (readErr !== undefined) {
      if (!this.data.has(key)) {
        this.lastWrite.delete(key);
        const prev = this.broken.get(key);
        this.broken.set(key, 'unreadable');
        if (prev !== 'unreadable' && !silent) {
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
      this.broken.delete(key);
      this.data.set(key, decoded.data);
      this.synced.set(key, { text, data: decoded.data });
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
    this.broken.delete(key);
    this.data.set(key, decoded.data);
    this.synced.set(key, { text, data: decoded.data });
    return true;
  }

  private async writeNow(folder: vscode.WorkspaceFolder, data: StoreData): Promise<void> {
    const key = uriKey(folder.uri);
    if (this.mode === 'workspaceState') {
      const text = serializeStore(data);
      await this.context.workspaceState.update(STATE_KEY + key, text);
      return;
    }
    const file = this.fileUri(folder);
    const expectedGen = this.reloadGen;
    let diskText: string | undefined;
    let diskExists = true;
    let decoded: ReturnType<typeof decodeStoreText> | undefined;
    for (let attempt = 0; ; attempt++) {
      try {
        diskText = await this.readStoreFile(file);
        diskExists = true;
      } catch (err) {
        if (isNotFound(err)) {
          diskText = undefined;
          diskExists = false;
        } else {
          if (!this.disposed && this.reloadGen === expectedGen && this.mode === 'file') {
            this.scheduleSave(folder);
          }
          return;
        }
      }
      if (this.reloadGen !== expectedGen || this.mode !== 'file') {
        return;
      }
      if (!diskExists) {
        decoded = undefined;
        break;
      }
      decoded = decodeStoreText(diskText);
      if (decoded.kind === 'ok') {
        break;
      }
      if (attempt < PRE_WRITE_READ_RETRIES) {
        await new Promise((r) => setTimeout(r, PRE_WRITE_READ_DELAY_MS));
        if (this.reloadGen !== expectedGen || this.mode !== 'file') {
          return;
        }
        continue;
      }
      break;
    }

    const currentLocal = this.data.get(key) ?? data;
    const sync = this.synced.get(key);
    let toWrite: StoreData;
    let mergedFromExternal = false;

    if (sync !== undefined && diskText === sync.text) {
      toWrite = currentLocal;
    } else {
      const resolved = decoded ?? decodeStoreText(diskText);
      if (resolved.kind === 'broken') {
        this.lastWrite.delete(key);
        this.saveDirty.delete(key);
        this.cancelScheduledSave(key);
        const prev = this.broken.get(key);
        this.broken.set(key, 'invalid');
        if (prev !== 'invalid') {
          void vscode.window.showWarningMessage(this.brokenMessage('invalid'));
        }
        return;
      }
      const base = sync?.data ?? emptyStore();
      const disk = resolved.data;
      const merged = mergeThreeWay(base, currentLocal, disk);
      this.data.set(key, merged);
      toWrite = merged;
      mergedFromExternal = true;
      if (merged === disk) {
        this.lastWrite.delete(key);
        this.synced.set(key, { text: diskText, data: disk });
        this.changed.fire(ALL_CHANGED);
        return;
      }
    }

    const outText = storeTextToWrite(toWrite, diskExists);
    if (outText === undefined) {
      this.synced.set(key, { text: undefined, data: toWrite });
      if (mergedFromExternal) {
        this.changed.fire(ALL_CHANGED);
      }
      return;
    }
    if (outText === diskText) {
      this.synced.set(key, { text: diskText, data: toWrite });
      if (mergedFromExternal) {
        this.changed.fire(ALL_CHANGED);
      }
      return;
    }

    this.writeSeq.set(key, (this.writeSeq.get(key) ?? 0) + 1);
    this.lastWrite.set(key, { text: outText, at: Date.now() });
    try {
      if (file.scheme === 'file') {
        await atomicWriteFile(file.fsPath, outText);
      } else {
        await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(folder.uri, '.vscode'));
        await vscode.workspace.fs.writeFile(file, new TextEncoder().encode(outText));
      }
    } catch (err) {
      this.lastWrite.delete(key);
      throw err;
    } finally {
      this.writeSeq.set(key, (this.writeSeq.get(key) ?? 0) + 1);
    }
    this.synced.set(key, { text: outText, data: toWrite });
    if (mergedFromExternal) {
      this.changed.fire(ALL_CHANGED);
    }
    if (!this.excludedChecked.has(key)) {
      this.excludedChecked.add(key);
      await ensureBookmarksFileExcluded(folder.uri).catch(() => undefined);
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
