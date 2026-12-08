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

/** 有號碼的書籤。 */
export type NumberedEntry =
  | { kind: 'line'; folder: vscode.WorkspaceFolder; uri: vscode.Uri; bookmark: LineBookmark }
  | { kind: 'symbol'; folder: vscode.WorkspaceFolder; uri: vscode.Uri; mark: SymbolMark };

/** 啟動或切換後在背景偵測到另一端存放位置有書籤的結果。 */
export interface OppositeStorageFound {
  from: StorageMode;
  to: StorageMode;
  data: Map<string, StoreData>;
}

/**
 * 書籤資料變動通知：
 * - `symbolsChanged`：函式標記（symbols）本身是否有變動，決定 FavoritesModel 是否需重新驗證檔案。
 * - `symbolDisplayChanged`：函式在「目前檔案／整個專案」中的顯示（★、✎、備註、書籤組）是否可能變動。
 */
export interface StoreChange {
  symbolsChanged: boolean;
  symbolDisplayChanged?: boolean;
}
const ALL_CHANGED: StoreChange = { symbolsChanged: true, symbolDisplayChanged: true };

const STATE_KEY = 'marks:';
/** 檔案監看器略過「自己剛寫入的同一份最新內容」的時間視窗（毫秒）；逾時或改為不同版本時一律視為外部變更。 */
const RECENT_WRITE_TTL_MS = 5000;
/** writeNow 寫前重讀遇到「檔案存在但內容空白或 JSON 壞掉」時的最大重讀次數與間隔（毫秒）。 */
const PRE_WRITE_READ_RETRIES = 5;
const PRE_WRITE_READ_DELAY_MS = 30;

/** 書籤檔進入保護狀態（不可覆寫）的原因：內容不是有效 JSON，或檔案暫時無法讀取。 */
export type BrokenReason = 'invalid' | 'unreadable';

/**
 * 每個工作區資料夾一份資料：預設存在 `.vscode/function-bookmarks.json`，
 * 也可改存編輯器的工作區儲存空間（不產生檔案）；個別工作區可透過指令覆寫全域設定。
 */
export class MarkStore implements vscode.Disposable {
  private data = new Map<string, StoreData>();
  /** 處於保護狀態的資料夾與原因（JSON 格式壞掉或讀不到）：不覆寫，避免蓋掉磁碟上原本的書籤。 */
  private broken = new Map<string, BrokenReason>();
  /** 同一個 broken 資料夾進行中的靜默重讀（single-flight，避免並發重複讀檔或重複觸發事件）。 */
  private recheckInFlight = new Map<string, Promise<boolean>>();
  /** 每個資料夾上次與磁碟同步時的原始文字（undefined 表示當時磁碟上沒有檔案）與資料，供寫入前三方合併當基準。 */
  private synced = new Map<string, { text: string | undefined; data: StoreData }>();
  /** 每個資料夾最近一次自己寫入的內容與時間戳：只略過短時間內同一份最新內容的重覆通知，手動還原成舊版不會被忽略。 */
  private lastWrite = new Map<string, { text: string; at: number }>();
  /** 每個資料夾的寫入序號：用來丟棄與寫入重疊的過期讀檔。 */
  private writeSeq = new Map<string, number>();
  /** 每次 reloadAll 遞增：用來丟棄切換儲存模式或工作區重載前尚未完成的舊讀檔。 */
  private reloadGen = 0;
  /** 每個資料夾進行中的單軌寫入迴圈（確保同一資料夾依序寫檔、不重疊）。 */
  private saveInFlight = new Map<string, Promise<void>>();
  /** 標記寫入途中又有更新的資料夾：目前寫入完成後自動補寫最新 `this.data`。 */
  private saveDirty = new Map<string, vscode.WorkspaceFolder>();
  /** 延後寫入中的資料夾（連同 folder 參考一起保存，資料夾移出工作區後 dispose 也能清乾淨）。 */
  private pendingSaves = new Map<string, { folder: vscode.WorkspaceFolder; timer: NodeJS.Timeout }>();
  private disposed = false;
  private excludedChecked = new Set<string>();
  private watchers: vscode.Disposable[] = [];
  private readonly changed = new vscode.EventEmitter<StoreChange>();
  readonly onDidChange = this.changed.event;
  /** 切換存放位置或等待搬移決定期間，不可清除的分支快照（啟動檢查完成前也保護空白資料夾）。 */
  private readonly protection = new SnapshotProtection((folder) => this.hasData(folder));
  /** 快照保護範圍縮小（例如啟動檢查結束或使用者點了「保持空白」）：讓外部監看補清理不再需要的快照。 */
  readonly onDidChangeSnapshotProtection = this.protection.onDidChange;
  /** 已處理過的另一端來源資料（雜湊）。 */
  private readonly handledOpposite: HandledOppositeRecords;
  private oppositeCheckInFlight: Promise<OppositeStorageFound | undefined> | undefined;
  private disposables: vscode.Disposable[] = [];
  private mode: StorageMode;
  private oppositePromptActive = false;
  /** 給測試用：最近一次切換儲存模式時準備搬移的資訊（來源有資料時才記錄）。 */
  lastStorageSwitch?: { from: StorageMode; to: StorageMode; targetHadData: boolean; prevData: Map<string, StoreData> };
  /** 給測試用：最近一次背景檢查另一端存放位置時發現的可複製資料。 */
  lastOppositeCheck?: OppositeStorageFound;
  /** 給測試用：停用互動通知避免測試中殘留提示。 */
  suppressStoragePrompt = false;
  /** 給測試用：覆寫讀取書籤檔的底層實作（用以穩定模擬權限或鎖檔等讀取失敗）。 */
  readStoreFile: (file: vscode.Uri) => Promise<string> = async (file) =>
    file.scheme === 'file'
      ? fs.readFile(file.fsPath, 'utf8')
      : new TextDecoder().decode(await vscode.workspace.fs.readFile(file));

  constructor(private readonly context: vscode.ExtensionContext) {
    this.handledOpposite = new HandledOppositeRecords(context.workspaceState);
    this.mode = this.effectiveStorageMode();
  }

  /** 目前這個工作區生效的存放模式：個別選擇優先，否則使用設定（全系統單一來源）。 */
  effectiveStorageMode(): StorageMode {
    return storageMode(this.context.workspaceState);
  }

  /** 目前這個工作區個別選擇的存放模式；undefined 代表跟隨設定。 */
  workspaceStorageOverride(): StorageMode | undefined {
    return workspaceStorageOverride(this.context.workspaceState);
  }

  /** 這個檔案（uriKey）是否正在等待搬移決定，暫時不可清除其分支快照。 */
  isSnapshotProtected(fileUriKey: string): boolean {
    return this.protection.isProtected(fileUriKey);
  }

  /** 等目前進行中的另一端存放背景檢查完成（供外部監看與測試同步用）。 */
  async waitOppositeCheck(): Promise<void> {
    if (this.oppositeCheckInFlight) {
      await this.oppositeCheckInFlight;
    }
  }

  /** 兩條路徑是否指向同一份書籤檔（Windows 忽略大小寫）。 */
  private sameBookmarksFile(folder: vscode.WorkspaceFolder, uri: vscode.Uri): boolean {
    const active = this.fileUri(folder);
    if (process.platform === 'win32' && active.scheme === 'file' && uri.scheme === 'file') {
      return active.fsPath.toLowerCase() === uri.fsPath.toLowerCase();
    }
    return sameUri(active, uri);
  }

  /** 指定檔案是不是這個資料夾目前正在使用的書籤檔（存放模式為 file 且路徑相同）。 */
  isActiveBookmarksFile(folder: vscode.WorkspaceFolder, uri: vscode.Uri): boolean {
    return this.effectiveStorageMode() === 'file' && this.sameBookmarksFile(folder, uri);
  }

  /**
   * 透過「匯入書籤」匯入書籤檔後呼叫：
   * - 若匯入的正是 workspaceState 模式下的另一端書籤檔（`.vscode/function-bookmarks.json`），
   *   會把合併或取代後的結果同步寫回該書籤檔，讓兩端內容一致。
   * - 若匯入的內容與另一端存放位置相同（或正是該資料夾的 `.vscode/function-bookmarks.json`），
   *   記為已處理（handledOppositeStorage）並解除快照保護，避免之後重開又重複提示複製。
   */
  async markOppositeHandledIfMatches(
    folder: vscode.WorkspaceFolder,
    importedData: StoreData,
    sourceUri?: vscode.Uri,
  ): Promise<boolean> {
    // 目前這端的書籤檔壞掉時匯入其實沒寫進去：不同步、不記為已處理，也不解除快照保護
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
    // 若有空白資料夾，啟動背景檢查另一端存放完成前先保護快照（避免 activate 期間的 onDidChange 提前清光）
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

  /** 建立「選擇這個專案的書籤存放位置」QuickPick 項目：標出目前選項與實際生效的存放端。 */
  storagePickItems(): StoragePickItem[] {
    return storagePickItems({ override: this.workspaceStorageOverride(), setting: settingStorageMode(), effective: this.effectiveStorageMode() });
  }

  /**
   * 讓使用者為這個工作區個別選擇書籤存放位置，或恢復跟隨設定。
   * 選擇存在 workspaceState（不寫進專案任何檔案）；實際存放模式改變時沿用既有搬移流程。
   */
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

  /** 切換 storage（file ↔ workspaceState）時載入新目標並提示是否搬移書籤，絕不悄悄覆蓋目標端既有資料。 */
  private async onStorageModeChanged(): Promise<void> {
    const nextMode = this.effectiveStorageMode();
    if (nextMode === this.mode) {
      return;
    }
    const prevMode = this.mode;
    await this.flush();
    const prevData = new Map(this.data);
    const sourceKeys = [...prevData.entries()].filter(([, d]) => hasStoreData(d)).map(([k]) => k);
    // 在 reloadAll 觸發外部監看 seed() 前先保護來源端檔案的分支快照，避免等待搬移決定時被清空
    this.protection.set(sourceKeys.length ? this.collectBookmarkFileKeys(prevData) : new Set());
    this.mode = nextMode;
    await this.reloadAll();
    // 主動切到新模式時，清掉該模式先前已處理過的紀錄，讓這次切換可以正常提示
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

  /** 把切換前的書籤資料複製、合併或取代到目前的儲存端，並同步寫回另一端存放位置（供互動提示與測試使用）。 */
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
        // 使用者在通知開著的期間若已新增書籤，選複製時合併而非覆蓋
        if (action === 'copy' && hasStoreData(cur)) {
          return mergeStoreData(cur, src!);
        }
        return src!;
      });
      // 目前這端的書籤檔壞掉時 update 已跳錯誤、沒有寫入：不同步另一端，也不記為已處理（之後檢查另一端時不會被當成已處理而略過）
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

  /** 檢查目前存放端空白、但另一端存放位置有這個資料夾書籤的情況（啟動背景呼叫，不阻擋啟動）。 */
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
      // 讀取期間若已切換模式，放棄這次結果
      if (this.effectiveStorageMode() !== currentMode) {
        return undefined;
      }
      const foundData = new Map<string, StoreData>();
      for (const [folder, other] of entries) {
        if (!hasStoreData(other) || this.hasData(folder)) {
          continue;
        }
        // 另一端內容雜湊與上次處理過（複製／合併／取代／保持空白）相同時不再提示，避免把刻意清光的書籤復活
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

  /** 套用使用者對「另一端有書籤」提示的選擇（複製過來或保持空白並記住）。 */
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
      // 沒點任何選項（關掉或重開）：不記住已處理、保留快照保護，下次啟動會再提示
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
    // 通知開著的期間已經又切換到別的存放位置：這個選擇作廢
    if (!choice || this.effectiveStorageMode() !== to) {
      return;
    }
    if (choice === 'keep') {
      // 明確選擇保持空白／保留現有資料：記住來源雜湊並解除快照保護，避免之後清光書籤時把舊來源復活
      await this.markOppositeHandled(to, hashesOfDataMap(prevData));
      this.protection.release(this.collectBookmarkFileKeys(prevData));
      return;
    }
    await this.migrateStorageData(prevData, choice);
  }

  dispose(): void {
    this.disposed = true;
    // 立刻清掉所有延遲存檔 timer（包含已移出工作區的資料夾），並觸發寫入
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

  /** 目前分支名稱（由 BranchService 提供），決定「只屬於某分支」的書籤要不要顯示。 */
  branchOf: (folder: vscode.WorkspaceFolder) => string | undefined = () => undefined;

  isVisible(folder: vscode.WorkspaceFolder, b: LineBookmark): boolean {
    return visibleOnBranch(b, this.branchOf(folder));
  }

  /** 來源篩選：被隱藏的來源（自己的為空字串）。只影響顯示，書籤仍會跟著程式碼移動。 */
  private hiddenSources = new Set<string>();
  /** 篩選變了：由 extension 存進 workspace state。 */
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

  /** 匯入後確保看得到這些來源。 */
  showSources(sources: string[]): void {
    if (sources.some((s) => this.hiddenSources.has(s))) {
      this.setHiddenSources(this.hiddenSourceList.filter((s) => !sources.includes(s)));
    }
  }

  /** 依來源篩選，這筆書籤要不要顯示（行號書籤、函式書籤都適用；函式書籤一律是自己的）。 */
  shownBySource(b: { source?: { author: string } }): boolean {
    return !this.hiddenSources.has(b.source?.author ?? '');
  }

  /** 函式書籤（一律是自己的）目前要不要顯示。 */
  get favoritesShown(): boolean {
    return !this.hiddenSources.has('');
  }

  /** 書籤組：目前選的組名（就是一個標籤）；undefined 表示顯示全部書籤。只影響顯示，書籤仍會跟著程式碼移動。 */
  private bookmarkSet: string | undefined;
  /** 書籤組變了：由 extension 存進 workspace state。 */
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
    // 書籤組不改變磁碟上的函式標記，不必讓 FavoritesModel 重掃檔案，但會影響函式列的 ★ 顯示
    this.changed.fire({ symbolsChanged: false, symbolDisplayChanged: true });
  }

  /** 依目前的書籤組，這筆書籤（行號或函式）在不在組裡。 */
  inActiveSet(b: { tags?: string[] }): boolean {
    return inBookmarkSet(b.tags, this.bookmarkSet);
  }

  /** 這個函式書籤畫面上要不要顯示：「我的」沒被來源篩選隱藏，且在目前的書籤組裡。 */
  favoriteShown(mark: { favorite?: boolean; tags?: string[] } | undefined): boolean {
    return !!mark?.favorite && this.favoritesShown && this.inActiveSet(mark);
  }

  /** 行號書籤在目前分支上：不是只屬於別的分支，也不是「不在此分支」（那時行號對應的是別的分支的內容）。 */
  isPresent(folder: vscode.WorkspaceFolder, b: LineBookmark): boolean {
    return this.isVisible(folder, b) && b.status !== 'notOnBranch';
  }

  /** 畫面上顯示的行號書籤：在目前分支上，且來源沒被篩選掉。行號旁圖示、搜尋、跳轉與游標所在行的操作都以此為準。 */
  isShown(folder: vscode.WorkspaceFolder, b: LineBookmark): boolean {
    return this.isPresent(folder, b) && this.shownBySource(b) && this.inActiveSet(b);
  }

  /** 某個檔案畫面上顯示的行號書籤（依行號排序）。 */
  shownBookmarksFor(uri: vscode.Uri): LineBookmark[] {
    const loc = this.locate(uri);
    return loc ? this.bookmarksFor(uri).filter((b) => this.isShown(loc.folder, b)) : [];
  }

  /** 所有畫面上顯示的行號書籤。`includeNotOnBranch`：側邊欄沒有隱藏「不在此分支」時也列出（灰色）。 */
  shownBookmarks(options: { includeNotOnBranch?: boolean } = {}): BookmarkEntry[] {
    return this.allBookmarks().filter(
      (e) =>
        this.shownBySource(e.bookmark) &&
        this.inActiveSet(e.bookmark) &&
        (options.includeNotOnBranch || e.bookmark.status !== 'notOnBranch'),
    );
  }

  /** 所有出現過的匯入來源（不含自己），依名稱排序。 */
  sources(): string[] {
    return collectSources(this.data.values());
  }

  /** 所有書籤（行號書籤與函式書籤）使用過的標籤，去重並排序。 */
  allTags(): string[] {
    return collectTags(this.allBookmarks(), this.allFavorites());
  }

  /** 所有資料夾的標籤顏色（同一個標籤在不同資料夾設了不同顏色時，以第一個資料夾為準）。 */
  tagColors(): Map<string, string> {
    return collectTagColors(this.folderData());
  }

  /** 已經用掉的號碼：號碼 → 書籤（行號書籤或函式書籤）。包含目前隱藏的書籤（號碼仍被佔用）。 */
  numbered(): Map<number, NumberedEntry> {
    return collectNumbered(this.folderData(), (folder, rel) => this.uriOf(folder, rel));
  }

  /** 依工作區資料夾順序列出各資料夾的資料。 */
  private folderData(): FolderData[] {
    return (vscode.workspace.workspaceFolders ?? []).map((folder) => ({ folder, data: this.data.get(uriKey(folder.uri)) }));
  }

  /** 通知畫面重新整理（例如切換分支後，顯示的書籤不同了）。 */
  notifyChanged(): void {
    this.changed.fire(ALL_CHANGED);
  }

  /** 所有書籤；預設不含只屬於別的分支（目前隱藏）的書籤。 */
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

  /** 這個檔案有沒有函式標記（書籤、自訂名稱、備註）。 */
  hasSymbolMarks(uri: vscode.Uri): boolean {
    const loc = this.locate(uri);
    return !!loc && (this.data.get(uriKey(loc.folder.uri))?.symbols ?? []).some((m) => m.file === loc.rel);
  }

  /** 這個資料夾目前有沒有任何書籤資料（函式標記、行號書籤或標籤顏色）。 */
  hasData(folder: vscode.WorkspaceFolder): boolean {
    const d = this.data.get(uriKey(folder.uri));
    return !!d && (d.symbols.length > 0 || (d.bookmarks ?? []).length > 0 || Object.keys(d.tagColors ?? {}).length > 0);
  }

  /** 這個資料夾的 tagColors 裡有沒有這個標籤的顏色設定。 */
  hasTagColor(folder: vscode.WorkspaceFolder, tag: string): boolean {
    const tc = this.data.get(uriKey(folder.uri))?.tagColors;
    return !!tc && Object.prototype.hasOwnProperty.call(tc, tag);
  }

  /** 某個檔案的書籤（依行號排序）。 */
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

  /** 這個資料夾處於保護狀態的原因；未受保護時回傳 undefined。 */
  brokenReason(folder: vscode.WorkspaceFolder): BrokenReason | undefined {
    return this.broken.get(uriKey(folder.uri));
  }

  private brokenMessage(reason: BrokenReason): string {
    return reason === 'unreadable'
      ? vscode.l10n.t("Couldn't read {0}. Bookmarks won't be saved until it can be read.", BOOKMARKS_FILE)
      : vscode.l10n.t('{0} is not valid JSON. Fix or delete it before making changes.', BOOKMARKS_FILE);
  }

  /** 跳出對應目前保護原因（格式損毀或無法讀取）的錯誤通知。 */
  showBrokenError(folder: vscode.WorkspaceFolder): void {
    const reason = this.broken.get(uriKey(folder.uri));
    if (reason) {
      void vscode.window.showErrorMessage(this.brokenMessage(reason));
    }
  }

  /**
   * 確認資料夾的書籤檔目前可寫入：
   * - 未處於保護狀態時直接回傳 true（不多做 await）。
   * - 處於保護狀態時對同一個資料夾以 single-flight 靜默重讀一次檔案（沿用一般 load 保護，不繞過寫入佇列）；
   *   若讀到正常內容或空檔而解除保護，觸發 `ALL_CHANGED` 讓側邊欄與函式書籤同步更新。
   */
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

  /** 靜默重讀所有處於保護狀態的工作區資料夾（視窗回到前景或手動重新整理時呼叫，不跳錯誤）。 */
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

  /**
   * 修改某個資料夾的資料；回傳同一個物件代表沒有變化，不會存檔。
   * `deferSave`：編輯時頻繁變動（例如行號平移）用，稍後再一次寫檔。
   * `joinSet`：使用者新增書籤時用；選了書籤組時，新建立的書籤自動加上組名標籤。
   */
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
      // 寫入前重讀發現磁碟上的書籤檔剛損毀時，writeNow 已拒寫並標記 broken：還原記憶體並回傳 false
      if (this.broken.has(key)) {
        if (this.data.get(key) === after) {
          this.data.set(key, before);
        }
        return false;
      }
    }
    // 只有行號書籤或標籤顏色變了時，函式書籤不必重掃；只有 mark.line 更新時「目前檔案」的 ★／✎／備註也不變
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

  /**
   * 同一資料夾的寫入排成單軌（single-flight + coalescing）：
   * 正在寫檔時只標記 dirty，目前這趟寫完後自動再寫最新一份 `this.data`，避免並發覆蓋或亂序。
   */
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

  /** 立刻寫入所有延後中的變更並等待進行中的寫入全部完成（停用擴充套件、切換儲存端、測試時用）。 */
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

  /** 讀取指定存放端的書籤資料（供檢查另一端與測試驗證使用）。 */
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

  /**
   * 將資料寫入指定的存放端（不改動 `this.mode` 與 `this.data`，供合併後同步另一端使用）。
   * - `file`：只在書籤檔已存在且未損毀時寫入（不新建檔案）；內容完全相同時略過寫入，避免改動檔案時間與 git 狀態。
   * - `workspaceState`：內容完全相同時略過寫入。
   * 回傳該端目前是否已與 `data` 一致；若因檔案不存在、損毀或寫入失敗而未同步則回傳 false（失敗不拋錯，只記錄）。
   */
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

  /** 這份文字是否為短時間內自己剛寫入的最新內容（避免監看事件重覆觸發）。 */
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

  /** 讀取資料；回傳是否有變化。非強制載入時，自己剛寫入或過期的讀檔不重複載入。 */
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
      // 本機檔案直接用 fs 讀取，避免啟動時走 VS Code FS IPC 排隊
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
      // 延後存檔或寫入途中偵測到外部變更（與上次同步內容不同且不是自己剛寫的）：
      // 取消延後計時並立刻排一次寫入，讓 writeNow 盡快完成三方合併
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
      // 其他讀取錯誤（被鎖、權限不足等）：已有資料時維持原狀（不清資料、不解除 broken）；
      // 啟動或 reloadAll 首次讀檔就失敗（!this.data.has(key)）時標記保護，避免之後 update 從空資料覆寫磁碟。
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
    // 讀到外部變更：清掉自己最近寫入紀錄，確保之後若再改回舊內容也會正常載入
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
    // 寫入前先重讀磁碟，偵測外部（例如 AI／CLI）是否修改過書籤檔；
    // 若檔案存在但內容為空白或 JSON 壞掉，可能是另一端退回非原子覆寫的瞬間，先短暫重讀再下結論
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
          // 其他讀取錯誤（鎖檔、權限等）：這次不寫，稍後重排一次寫入，絕不當成空檔覆寫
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
        // 磁碟上的書籤檔已損毀：絕不覆寫，進入 broken（invalid）並依既有規則警告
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
      // 合併結果與磁碟完全相同：不必重複寫檔，直接更新同步基準並通知畫面更新（不跳通知）
      if (merged === disk) {
        this.lastWrite.delete(key);
        this.synced.set(key, { text: diskText, data: disk });
        this.changed.fire(ALL_CHANGED);
        return;
      }
    }

    // 沒有任何資料且磁碟原本沒有檔案時不新建檔案（規則在 core/storeFile，CLI 共用）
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
