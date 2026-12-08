/**
 * CLI：在編輯器外讀寫專案的書籤（找專案根目錄、讀設定、讀寫 .vscode/function-bookmarks.json、讀程式檔）。
 * 只用 Node 的 fs，不依賴編輯器；判讀與計算都交給共用核心（src/core）。
 */
import * as fs from 'fs/promises';
import * as path from 'path';
import { visibleOnBranch } from '../bookmarks/model';
import { splitLines } from '../bookmarks/relocate';
import { atomicWriteFile } from '../core/atomicWrite';
import { checkLineBookmarks, detectWithRules, FavoriteStatus, resolveFavorite, rulesCover } from '../core/resolve';
import { ConfigReader, Settings, settingsFrom } from '../core/settings';
import { parseSettingsJson, readerFromSettings } from '../core/settingsFile';
import { BOOKMARKS_FILE, decodeStoreText, storeTextToWrite } from '../core/storeFile';
import { DetectedSymbol } from '../detection/types';
import { findGitDir, readBranch } from '../git/branch';
import { withExcludeEntry } from '../storage/gitExclude';
import { emptyStore, favorites, StoreData, SymbolMark } from '../storage/marks';
import { LineBookmark } from '../bookmarks/model';
import { stripBom } from '../util/bom';
import { isNotFound } from '../util/fsErrors';
import { languageForPath } from '../util/paths';

/** 使用者看得懂、AI 也能照著處理的錯誤（CLI 印出訊息並以非 0 結束）。 */
export class CliError extends Error {
  constructor(
    message: string,
    readonly code = 1,
  ) {
    super(message);
  }
}

const RETRYABLE_READ_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN']);

export interface ReadTextOptions {
  /** 錯誤訊息中顯示的目標名稱（預設為檔案路徑）。 */
  label?: string;
  /** 覆寫底層讀檔函式（單元測試用）。 */
  readFile?: (filePath: string) => Promise<string>;
  /** 遇到暫時性錯誤（EBUSY／EPERM／EACCES／EAGAIN）的最大重試次數（預設 5）。 */
  retries?: number;
  /** 每次重試間隔毫秒（預設 50）。 */
  retryDelayMs?: number;
}

/**
 * 讀取文字檔：
 * - 只有找不到檔案（`isNotFound`）時回傳 `undefined`。
 * - 遇到 `EBUSY`、`EPERM`、`EACCES`、`EAGAIN` 等暫時性錯誤會短暫重試。
 * - 重試後仍失敗或遇到其他讀取錯誤時丟出 `CliError`，避免誤把讀不到的書籤檔當成空檔覆寫。
 */
export async function readText(p: string, options: ReadTextOptions = {}): Promise<string | undefined> {
  const read = options.readFile ?? ((filePath: string) => fs.readFile(filePath, 'utf8'));
  const retries = options.retries ?? 5;
  const retryDelayMs = options.retryDelayMs ?? 50;
  for (let attempt = 0; ; attempt++) {
    try {
      return await read(p);
    } catch (err) {
      if (isNotFound(err)) {
        return undefined;
      }
      const code = (err as { code?: unknown } | null | undefined)?.code;
      if (typeof code === 'string' && RETRYABLE_READ_CODES.has(code) && attempt < retries) {
        await new Promise((r) => setTimeout(r, retryDelayMs));
        continue;
      }
      const target = options.label ?? p;
      const reason = typeof code === 'string' && code ? ` (${code})` : '';
      throw new CliError(`Could not read ${target}${reason}. Please try again shortly.`);
    }
  }
}

/** 讀取僅供參考、不會寫回原檔的檔案（設定檔、程式檔、git commondir 等）：任何讀取錯誤都當成沒有；會寫回原檔的（書籤檔、git exclude）須用 readText 嚴格區分。 */
async function readOptionalText(p: string): Promise<string | undefined> {
  try {
    return await fs.readFile(p, 'utf8');
  } catch {
    return undefined;
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.stat(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * 找專案根目錄：從 start 往上找最近一個有 .vscode 或 .git 的資料夾；都沒有就用 start。
 * 不再往更上層找別的書籤檔，避免子專案的指令改到上層專案的書籤。
 */
export async function findProjectRoot(start: string): Promise<string> {
  let cur = path.resolve(start);
  for (;;) {
    if ((await exists(path.join(cur, '.vscode'))) || (await exists(path.join(cur, '.git')))) {
      return cur;
    }
    const parent = path.dirname(cur);
    if (parent === cur) {
      return path.resolve(start);
    }
    cur = parent;
  }
}

/**
 * 「設定 AI Agent」複製到專案裡的 CLI（<root>/.cursor/skills/function-bookmarks/scripts/fb.js 等）：
 * 由自己的位置得知屬於哪個專案，不受執行時所在資料夾影響。不是這種位置時回傳 undefined。
 */
export function rootFromScriptPath(script: string | undefined): string | undefined {
  if (!script) {
    return undefined;
  }
  const parts = path.resolve(script).split(path.sep);
  const n = parts.length;
  const ok =
    n >= 6 &&
    parts[n - 1] === 'fb.js' &&
    parts[n - 2] === 'scripts' &&
    parts[n - 3] === 'function-bookmarks' &&
    parts[n - 4] === 'skills' &&
    ['.cursor', '.claude', '.agents'].includes(parts[n - 5]);
  return ok ? parts.slice(0, n - 5).join(path.sep) || path.sep : undefined;
}

/** 一筆書籤目前的狀態（行號為 0 起算）。 */
export interface ResolvedLine {
  kind: 'line';
  ref: string;
  file: string;
  line: number;
  status?: 'lost' | 'notOnBranch';
  bookmark: LineBookmark;
}

export interface ResolvedFunction {
  kind: 'function';
  ref: string;
  file: string;
  line: number;
  status?: Exclude<FavoriteStatus, 'ok'>;
  /** 這種檔案沒有內建規則（編輯器裡會改用語言伺服器）：CLI 無法確認位置，沿用記錄的行號。 */
  unverified?: boolean;
  mark: SymbolMark;
  symbol?: DetectedSymbol;
}

export type ResolvedItem = ResolvedLine | ResolvedFunction;

export interface SourceFile {
  text: string;
  lines: string[];
  languageId?: string;
  symbols: DetectedSymbol[];
  /** 內建或自訂規則能偵測這個檔案。 */
  covered: boolean;
}

export function functionRef(file: string, path: string): string {
  return `${file}#${path}`;
}

/** 書籤檔存在但讀到空白或壞掉 JSON 時的最大重讀次數與間隔（防範另一端退回非原子覆寫的瞬間）。 */
const STORE_CONTENT_RETRIES = 5;
const STORE_CONTENT_RETRY_DELAY_MS = 50;

export interface ProjectOptions {
  /** 覆寫讀取書籤檔的底層函式（單元測試用）。 */
  readStoreFile?: (filePath: string) => Promise<string>;
  /** 書籤檔內容暫時空白或格式壞掉時的重讀間隔毫秒（預設 50）。 */
  storeReadRetryDelayMs?: number;
}

export class Project {
  private sources = new Map<string, SourceFile | undefined>();
  /** 覆寫讀取書籤檔的底層函式（單元測試用；未設時由 readText 使用預設 fs.readFile）。 */
  readStoreFile?: (filePath: string) => Promise<string>;
  /** 書籤檔內容暫時空白或格式壞掉時的重讀間隔毫秒（預設 50）。 */
  storeReadRetryDelayMs: number;

  private constructor(
    readonly root: string,
    readonly config: ConfigReader,
    readonly settings: Settings,
    readonly branch: string | undefined,
    options: ProjectOptions = {},
  ) {
    this.readStoreFile = options.readStoreFile;
    this.storeReadRetryDelayMs = options.storeReadRetryDelayMs ?? STORE_CONTENT_RETRY_DELAY_MS;
  }

  static async open(root: string, options?: ProjectOptions): Promise<Project> {
    const settingsText = await readOptionalText(path.join(root, '.vscode', 'settings.json'));
    const config = readerFromSettings(settingsText === undefined ? undefined : parseSettingsJson(settingsText));
    const gitDir = await findGitDir(root);
    const branch = gitDir ? (await readBranch(gitDir))?.name : undefined;
    return new Project(root, config, settingsFrom(config), branch, options);
  }

  get name(): string {
    return path.basename(this.root);
  }

  get storeFile(): string {
    return path.join(this.root, BOOKMARKS_FILE);
  }

  /** 書籤是否設定成存在編輯器內部（這時 CLI 讀不到，也不能寫）。 */
  get storedInEditor(): boolean {
    return this.config<string>('storage', 'file') === 'workspaceState';
  }

  /**
   * 把使用者給的路徑轉成相對專案根目錄、以 / 分隔的路徑。
   * 可以是相對目前資料夾、相對專案根目錄或完整路徑；不在專案裡時丟出錯誤。
   */
  async relPath(input: string, cwd: string): Promise<string> {
    const candidates = path.isAbsolute(input) ? [input] : [path.resolve(cwd, input), path.resolve(this.root, input)];
    for (const abs of candidates) {
      const rel = path.relative(this.root, abs);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
        continue;
      }
      const posix = rel.split(path.sep).join('/');
      if (candidates.length === 1 || (await exists(abs))) {
        return posix;
      }
    }
    const first = candidates[0];
    const rel = path.relative(this.root, first);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new CliError(`${input} is outside the project (${this.root}).`);
    }
    return rel.split(path.sep).join('/');
  }

  /**
   * 讀書籤檔；若檔案存在但內容空白或 JSON 壞掉，先短暫重讀（防範另一端退回非原子覆寫的瞬間）。
   * 重讀後仍壞掉或無法讀取時丟出錯誤（不要在壞掉或鎖住的檔案上寫入）；仍為空白則維持當成空檔處理。
   */
  async readStore(): Promise<{ data: StoreData; exists: boolean }> {
    const readOpts: ReadTextOptions = {
      label: `bookmarks file (${BOOKMARKS_FILE})`,
      readFile: this.readStoreFile,
    };
    for (let attempt = 0; ; attempt++) {
      const text = await readText(this.storeFile, readOpts);
      if (text === undefined) {
        return { data: emptyStore(), exists: false };
      }
      const decoded = decodeStoreText(stripBom(text));
      if (decoded.kind === 'ok') {
        return { data: decoded.data, exists: true };
      }
      if (attempt < STORE_CONTENT_RETRIES) {
        await new Promise((r) => setTimeout(r, this.storeReadRetryDelayMs));
        continue;
      }
      if (decoded.kind === 'broken') {
        throw new CliError(`${BOOKMARKS_FILE} is not valid JSON. Fix or delete it in the editor first.`, 2);
      }
      return { data: decoded.data, exists: true };
    }
  }

  /**
   * 讀出最新內容、套用修改、寫回（先寫暫存檔再改名，避免編輯器讀到寫一半的檔案）。
   * 第一次建立書籤檔時加進 .git/info/exclude（個人書籤不提交，與套件的做法相同）。
   */
  async updateStore(mutate: (data: StoreData) => StoreData): Promise<StoreData> {
    if (this.storedInEditor) {
      throw new CliError(
        'Bookmarks of this project are stored inside the editor (functionBookmarks.storage = workspaceState), so the CLI cannot change them. Switch the storage to the project file in the editor first.',
        3,
      );
    }
    const { data, exists: had } = await this.readStore();
    const next = mutate(data);
    if (next === data) {
      return data;
    }
    const text = storeTextToWrite(next, had);
    if (text === undefined) {
      return next;
    }
    await atomicWriteFile(this.storeFile, text);
    if (!had) {
      await this.excludeFromGit().catch(() => undefined);
    }
    return next;
  }

  private async excludeFromGit(): Promise<void> {
    const gitDir = await findGitDir(this.root);
    if (!gitDir) {
      return;
    }
    const common = (await readOptionalText(path.join(gitDir, 'commondir')))?.trim();
    const shared = common ? path.resolve(gitDir, common) : gitDir;
    const repoRoot = path.dirname(gitDir.endsWith(`${path.sep}.git`) ? gitDir : shared);
    const entry = path.relative(repoRoot, this.storeFile).split(path.sep).join('/');
    const excludeFile = path.join(shared, 'info', 'exclude');
    // 讀不到 exclude 不可當成空檔，避免後續 writeFile 蓋掉使用者原本的忽略規則（外層已有 .catch，失敗不影響主指令）
    const next = withExcludeEntry(await readText(excludeFile), entry.startsWith('..') ? BOOKMARKS_FILE : entry);
    if (next !== undefined) {
      await fs.mkdir(path.dirname(excludeFile), { recursive: true });
      await fs.writeFile(excludeFile, next, 'utf8');
    }
  }

  /** 讀程式檔並偵測函式（同一個檔案只讀一次）；讀不到時回傳 undefined。 */
  async source(file: string): Promise<SourceFile | undefined> {
    if (this.sources.has(file)) {
      return this.sources.get(file);
    }
    const full = path.join(this.root, ...file.split('/'));
    const raw = await readOptionalText(full);
    let src: SourceFile | undefined;
    if (raw !== undefined) {
      const text = stripBom(raw);
      const languageId = languageForPath(file);
      const posixFull = full.split(path.sep).join('/');
      const covered = rulesCover(this.settings, languageId, file, posixFull);
      const symbols = covered && languageId ? detectWithRules(text, languageId, this.settings, file, posixFull).symbols : [];
      src = { text, lines: splitLines(text), languageId, symbols, covered };
    }
    this.sources.set(file, src);
    return src;
  }

  /** 列出目前分支看得到的所有書籤與它們現在的位置（不改書籤檔）。 */
  async resolveAll(data: StoreData): Promise<ResolvedItem[]> {
    const out: ResolvedItem[] = [];
    const bookmarks = (data.bookmarks ?? []).filter((b) => visibleOnBranch(b, this.branch));
    const stored = (b: LineBookmark) => (b.status === 'lost' || b.status === 'notOnBranch' ? b.status : undefined);
    for (const file of [...new Set(bookmarks.map((b) => b.file))]) {
      const inFile = bookmarks.filter((b) => b.file === file);
      const src = await this.source(file);
      const checked = src ? new Map(checkLineBookmarks(inFile.filter((b) => !stored(b)), src.lines, src.symbols).map((r) => [r.id, r])) : undefined;
      for (const b of inFile) {
        const c = checked?.get(b.id);
        out.push({
          kind: 'line',
          ref: b.id,
          file,
          line: c?.line ?? b.line,
          // 編輯器已判定的狀態優先；檔案讀不到時一律需確認
          status: stored(b) ?? (src ? c?.status : 'lost'),
          bookmark: b,
        });
      }
    }
    for (const mark of favorites(data)) {
      const src = await this.source(mark.file);
      if (src && !src.covered) {
        out.push({ kind: 'function', ref: functionRef(mark.file, mark.path), file: mark.file, line: mark.line ?? 0, unverified: true, mark });
        continue;
      }
      const r = resolveFavorite(mark, src?.symbols);
      out.push({
        kind: 'function',
        ref: functionRef(mark.file, mark.path),
        file: mark.file,
        line: r.symbol?.nameLine ?? mark.line ?? 0,
        status: r.status === 'ok' ? undefined : r.status,
        mark,
        symbol: r.symbol,
      });
    }
    return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  }
}
