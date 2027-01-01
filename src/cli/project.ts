import * as fs from 'fs/promises';
import * as path from 'path';
import { visibleOnBranch } from '../bookmarks/model';
import { splitLines } from '../bookmarks/relocate';
import { atomicWriteFile } from '../core/atomicWrite';
import { decodeBytes, encodingFromSettings, isGarbled } from '../core/encoding';
import { FileLockOptions, FileLockTimeoutError, withFileLock } from '../core/fileLock';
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
import { FolderAwayError, readUnlessAway } from '../core/folderAway';
import { isNotFound } from '../util/fsErrors';
import { isFile, pathExists, readTextIfExists } from '../util/nodeFiles';
import { languageForPath } from '../util/paths';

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
  label?: string;
  folder?: string;
  readFile?: (filePath: string) => Promise<string>;
  retries?: number;
  retryDelayMs?: number;
}

export async function readText(p: string, options: ReadTextOptions = {}): Promise<string | undefined> {
  const { folder } = options;
  const readFile = options.readFile ?? ((filePath: string) => fs.readFile(filePath, 'utf8'));
  const read = () => (folder === undefined ? readFile(p) : readUnlessAway(() => readFile(p), () => pathExists(folder), `${folder} is unavailable`));
  const retries = options.retries ?? 5;
  const retryDelayMs = options.retryDelayMs ?? 50;
  for (let attempt = 0; ; attempt++) {
    try {
      return await read();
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
      const why = err instanceof FolderAwayError ? err.message : code;
      const reason = typeof why === 'string' && why ? ` (${why})` : '';
      throw new CliError(`Could not read ${target}${reason}. Please try again shortly.`);
    }
  }
}

async function readOptionalBytes(p: string): Promise<Uint8Array | undefined> {
  try {
    return await fs.readFile(p);
  } catch {
    return undefined;
  }
}

export async function findProjectRoot(start: string): Promise<string> {
  let cur = path.resolve(start);
  for (;;) {
    if ((await pathExists(path.join(cur, '.vscode'))) || (await pathExists(path.join(cur, '.git')))) {
      return cur;
    }
    const parent = path.dirname(cur);
    if (parent === cur) {
      return path.resolve(start);
    }
    cur = parent;
  }
}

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
  covered: boolean;
  garbled: boolean;
}

export function functionRef(file: string, path: string): string {
  return `${file}#${path}`;
}

const STORE_CONTENT_RETRIES = 5;
const STORE_CONTENT_RETRY_DELAY_MS = 50;

export interface ProjectOptions {
  readStoreFile?: (filePath: string) => Promise<string>;
  storeReadRetryDelayMs?: number;
  lockOptions?: FileLockOptions;
}

export class Project {
  private sources = new Map<string, SourceFile | undefined>();
  readStoreFile?: (filePath: string) => Promise<string>;
  storeReadRetryDelayMs: number;
  lockOptions?: FileLockOptions;

  private constructor(
    readonly root: string,
    readonly config: ConfigReader,
    readonly settings: Settings,
    readonly branch: string | undefined,
    private readonly rawSettings: Record<string, unknown> | undefined,
    options: ProjectOptions = {},
  ) {
    this.readStoreFile = options.readStoreFile;
    this.storeReadRetryDelayMs = options.storeReadRetryDelayMs ?? STORE_CONTENT_RETRY_DELAY_MS;
    this.lockOptions = options.lockOptions;
  }

  static async open(root: string, options?: ProjectOptions): Promise<Project> {
    const settingsText = await readTextIfExists(path.join(root, '.vscode', 'settings.json'));
    const rawSettings = settingsText === undefined ? undefined : parseSettingsJson(settingsText);
    const config = readerFromSettings(rawSettings);
    const gitDir = await findGitDir(root);
    const branch = gitDir ? (await readBranch(gitDir))?.name : undefined;
    return new Project(root, config, settingsFrom(config), branch, rawSettings, options);
  }

  get name(): string {
    return path.basename(this.root);
  }

  get storeFile(): string {
    return path.join(this.root, BOOKMARKS_FILE);
  }

  get storedInEditor(): boolean {
    return this.config<string>('storage', 'file') === 'workspaceState';
  }

  async relPath(input: string, cwd: string): Promise<string> {
    const candidates = path.isAbsolute(input) ? [input] : [path.resolve(cwd, input), path.resolve(this.root, input)];
    for (const abs of candidates) {
      const rel = path.relative(this.root, abs);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
        continue;
      }
      const posix = rel.split(path.sep).join('/');
      if (candidates.length === 1 || (await pathExists(abs))) {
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

  async hasFile(input: string, cwd: string): Promise<boolean> {
    return (await isFile(path.resolve(cwd, input))) || isFile(path.resolve(this.root, input));
  }

  async readStore(): Promise<{ data: StoreData; exists: boolean }> {
    const readOpts: ReadTextOptions = {
      label: `bookmarks file (${BOOKMARKS_FILE})`,
      folder: this.root,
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

  async updateStore(mutate: (data: StoreData) => StoreData): Promise<StoreData> {
    if (this.storedInEditor) {
      throw new CliError(
        'Bookmarks of this project are stored inside the editor (functionBookmarks.storage = workspaceState), so the CLI cannot change them. Switch the storage to the project file in the editor first.',
        3,
      );
    }
    let created = false;
    let next: StoreData;
    try {
      next = await withFileLock(
        this.storeFile,
        async () => {
          const { data, exists: had } = await this.readStore();
          const updated = mutate(data);
          if (updated === data) {
            return data;
          }
          const text = storeTextToWrite(updated, had);
          if (text === undefined) {
            return updated;
          }
          await atomicWriteFile(this.storeFile, text);
          created = !had;
          return updated;
        },
        { onTimeout: 'throw', ...this.lockOptions },
      );
    } catch (err) {
      if (err instanceof FileLockTimeoutError) {
        throw new CliError('Bookmarks file is busy. Please try again shortly.');
      }
      throw err;
    }
    if (created) {
      await this.excludeFromGit().catch(() => undefined);
    }
    return next;
  }

  private async excludeFromGit(): Promise<void> {
    const gitDir = await findGitDir(this.root);
    if (!gitDir) {
      return;
    }
    const common = (await readText(path.join(gitDir, 'commondir'), { folder: gitDir }))?.trim();
    const shared = common ? path.resolve(gitDir, common) : gitDir;
    const repoRoot = path.dirname(gitDir.endsWith(`${path.sep}.git`) ? gitDir : shared);
    const entry = path.relative(repoRoot, this.storeFile).split(path.sep).join('/');
    const excludeFile = path.join(shared, 'info', 'exclude');
    const next = withExcludeEntry(await readText(excludeFile, { folder: shared }), entry.startsWith('..') ? BOOKMARKS_FILE : entry);
    if (next !== undefined) {
      await fs.mkdir(path.dirname(excludeFile), { recursive: true });
      await fs.writeFile(excludeFile, next, 'utf8');
    }
  }

  async source(file: string): Promise<SourceFile | undefined> {
    if (this.sources.has(file)) {
      return this.sources.get(file);
    }
    const full = path.join(this.root, ...file.split('/'));
    const raw = await readOptionalBytes(full);
    let src: SourceFile | undefined;
    if (raw !== undefined) {
      const encoding = encodingFromSettings(this.rawSettings, languageForPath(file));
      const text = decodeBytes(raw, encoding);
      if (text !== undefined) {
        const languageId = languageForPath(file, text);
        const posixFull = full.split(path.sep).join('/');
        const covered = rulesCover(this.settings, languageId, file, posixFull);
        const symbols = covered && languageId ? detectWithRules(text, languageId, this.settings, file, posixFull).symbols : [];
        src = { text, lines: splitLines(text), languageId, symbols, covered, garbled: isGarbled(raw, text) };
      }
    }
    this.sources.set(file, src);
    return src;
  }

  async resolveAll(data: StoreData): Promise<ResolvedItem[]> {
    const out: ResolvedItem[] = [];
    const bookmarks = (data.bookmarks ?? []).filter((b) => visibleOnBranch(b, this.branch));
    const stored = (b: LineBookmark) => (b.status === 'lost' || b.status === 'notOnBranch' ? b.status : undefined);
    for (const file of [...new Set(bookmarks.map((b) => b.file))]) {
      const inFile = bookmarks.filter((b) => b.file === file);
      const src = await this.source(file);
      if (src?.garbled) {
        out.push(...inFile.map((b): ResolvedItem => ({ kind: 'line', ref: b.id, file, line: b.line, status: stored(b), bookmark: b })));
        continue;
      }
      const checked = src ? new Map(checkLineBookmarks(inFile.filter((b) => !stored(b)), src.lines, src.symbols).map((r) => [r.id, r])) : undefined;
      for (const b of inFile) {
        const c = checked?.get(b.id);
        out.push({
          kind: 'line',
          ref: b.id,
          file,
          line: c?.line ?? b.line,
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
