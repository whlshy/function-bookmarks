import * as vscode from 'vscode';
import { DetectedSymbol } from '../detection/types';
import { addBookmark, clearNumber, MarkKey, setFavorite, setSymbolExtras, setTagColor, setTags, updateBookmark } from '../storage/marks';
import { MarkStore, NumberedEntry } from '../storage/store';
import { FavoritesModel } from '../symbols/favorites';
import { SymbolService } from '../symbols/symbolService';
import { autoNumbers, BookmarkCommands, bookmarkTitle, JumpOptions, jumpToBookmark, notifyMissingBookmarkFile } from './commands';
import { circled, nextFreeNumber, PALETTE, paletteColor } from './decor';
import { findAvailableTourStep, parseTags } from './model';
import { noticeJoinedSet, pickTags } from './sets';
import { itemTags, allBookmarkItems } from './unified';
import { goToNumberKeys, setNumberKey, setNumberKeys } from '../util/shortcuts';

export type ExtrasTarget =
  | { kind: 'line'; folder: vscode.WorkspaceFolder; uri: vscode.Uri; id: string; title: string; number?: number; color?: string; tags?: string[]; join?: boolean }
  | { kind: 'symbol'; folder: vscode.WorkspaceFolder; uri: vscode.Uri; key: MarkKey; title: string; number?: number; color?: string; tags?: string[]; join?: boolean };

interface NodeLike {
  type?: string;
  entry?: { folder: vscode.WorkspaceFolder; uri: vscode.Uri; bookmark: { id: string } };
  fav?: { folder: vscode.WorkspaceFolder; uri: vscode.Uri; mark: MarkKey };
  uri?: vscode.Uri;
  symbol?: DetectedSymbol;
  by?: string;
  key?: string;
}

const COLOR_NAMES: Record<string, () => string> = {
  red: () => vscode.l10n.t('Red'),
  orange: () => vscode.l10n.t('Orange'),
  yellow: () => vscode.l10n.t('Yellow'),
  green: () => vscode.l10n.t('Green'),
  teal: () => vscode.l10n.t('Teal'),
  blue: () => vscode.l10n.t('Blue'),
  purple: () => vscode.l10n.t('Purple'),
  pink: () => vscode.l10n.t('Pink'),
  gray: () => vscode.l10n.t('Gray'),
};

export function colorName(id: string): string {
  return COLOR_NAMES[id]?.() ?? id;
}

function entryTitle(e: NumberedEntry): string {
  return e.kind === 'line' ? bookmarkTitle(e.bookmark) : (e.mark.alias ?? e.mark.path.split('.').pop() ?? e.mark.path);
}

function entryWhere(e: NumberedEntry): string {
  return e.kind === 'line' ? `${e.bookmark.file}:${e.bookmark.line + 1}` : `${e.mark.file} › ${e.mark.path}`;
}

type PendingTarget =
  | { pending: true; kind: 'line'; folder: vscode.WorkspaceFolder; uri: vscode.Uri; rel: string; doc: vscode.TextDocument; line: number; title: string; number?: undefined; color?: undefined }
  | { pending: true; kind: 'symbol'; folder: vscode.WorkspaceFolder; uri: vscode.Uri; key: MarkKey; line: number; title: string; number?: undefined; color?: undefined };

type ResolvedTarget = (ExtrasTarget & { pending?: false }) | PendingTarget;

function sameTarget(e: NumberedEntry, t: ResolvedTarget): boolean {
  if (t.pending || e.folder !== t.folder) {
    return false;
  }
  return e.kind === 'line'
    ? t.kind === 'line' && e.bookmark.id === t.id
    : t.kind === 'symbol' && e.mark.file === t.key.file && e.mark.path === t.key.path && e.mark.kind === t.key.kind;
}

export interface TourStepResult {
  number: number;
  index: number;
  total: number;
  title: string;
  uri: vscode.Uri;
  line: number;
  hasNote: boolean;
}

export class BookmarkExtras {
  private lastTourNumber: number | undefined;
  lastTourStatus: string | undefined;

  constructor(
    private readonly store: MarkStore,
    private readonly service: SymbolService,
    private readonly favorites: FavoritesModel,
    private readonly bookmarks: BookmarkCommands,
    private readonly openFavorite: (fav: FavoritesModel['all'][number], options?: JumpOptions) => Promise<boolean>,
    private readonly beforeShowHover?: () => Promise<void>,
  ) {}

  async target(node?: unknown, create = false): Promise<ExtrasTarget | undefined> {
    const n = node as NodeLike | undefined;
    if (n?.type === 'bookmark' && n.entry) {
      const b = this.store.bookmarksFor(n.entry.uri, { includeHidden: true }).find((x) => x.id === n.entry!.bookmark.id);
      return b && { kind: 'line', folder: n.entry.folder, uri: n.entry.uri, id: b.id, title: bookmarkTitle(b), number: b.number, color: b.color, tags: b.tags };
    }
    if (n?.type === 'favorite' && n.fav) {
      return this.symbolTarget(n.fav.uri, n.fav.mark);
    }
    if (n?.type === 'symbol' && n.uri && n.symbol) {
      const loc = this.store.locate(n.uri);
      if (!loc) {
        return undefined;
      }
      const key: MarkKey = { file: loc.rel, path: n.symbol.path, kind: n.symbol.kind };
      if (!this.store.get(n.uri, key)?.favorite) {
        if (!create) {
          return undefined;
        }
        await vscode.commands.executeCommand('functionBookmarks.addFavorite', node);
      }
      return this.symbolTarget(n.uri, key);
    }
    const at = n?.type === 'line' && n.uri && typeof (n as { line?: unknown }).line === 'number' ? { uri: n.uri, line: (n as { line: number }).line } : undefined;
    const editor = vscode.window.activeTextEditor;
    const doc = at ? await vscode.workspace.openTextDocument(at.uri) : editor?.document;
    if (!doc) {
      return undefined;
    }
    const uri = doc.uri;
    const line = at?.line ?? editor!.selection.active.line;
    const found = await this.atLine(doc, line);
    if (found || !create) {
      return found;
    }
    if (!this.store.locate(uri)) {
      void vscode.window.showWarningMessage(vscode.l10n.t('Only files inside a workspace folder can be bookmarked.'));
      return undefined;
    }
    await this.bookmarks.toggle({ uri, line });
    return this.atLine(doc, line, true);
  }

  private symbolTarget(uri: vscode.Uri, key: Pick<MarkKey, 'path' | 'kind'>): ExtrasTarget | undefined {
    const k = this.store.keyFor(uri, key);
    const mark = this.store.get(uri, key);
    if (!k || !mark?.favorite) {
      return undefined;
    }
    return {
      kind: 'symbol',
      folder: k.folder,
      uri,
      key: { file: k.file, path: k.path, kind: k.kind },
      title: mark.alias ?? key.path.split('.').pop() ?? key.path,
      number: mark.number,
      color: mark.color,
      tags: mark.tags,
    };
  }

  private async atLine(doc: vscode.TextDocument, line: number, includeHiddenMine = false, includeOutOfSet = false): Promise<ExtrasTarget | undefined> {
    const loc = this.store.locate(doc.uri);
    if (!loc) {
      return undefined;
    }
    const visible = await this.visibleAtLine(doc, line, includeHiddenMine);
    if (visible || !includeOutOfSet) {
      return visible;
    }
    const outside = await this.bookmarks.outOfSetAt(doc, [line]);
    const b = this.store.bookmarksFor(doc.uri).find((x) => outside.ids.includes(x.id));
    if (b) {
      return { kind: 'line', folder: loc.folder, uri: doc.uri, id: b.id, title: bookmarkTitle(b), number: b.number, color: b.color, tags: b.tags, join: true };
    }
    const key = outside.keys[0];
    const t = key && this.symbolTarget(doc.uri, key);
    return t ? { ...t, join: true } : undefined;
  }

  private async visibleAtLine(doc: vscode.TextDocument, line: number, includeHiddenMine: boolean): Promise<ExtrasTarget | undefined> {
    const loc = this.store.locate(doc.uri);
    if (!loc) {
      return undefined;
    }
    const b =
      this.store.shownBookmarksFor(doc.uri).find((x) => x.line === line) ??
      (includeHiddenMine ? this.bookmarks.hiddenMineAt(doc.uri, [line])[0] : undefined);
    if (b) {
      return { kind: 'line', folder: loc.folder, uri: doc.uri, id: b.id, title: bookmarkTitle(b), number: b.number, color: b.color, tags: b.tags };
    }
    let hit: DetectedSymbol | undefined;
    const walk = (list: DetectedSymbol[]) => {
      for (const s of list) {
        const mark = this.store.get(doc.uri, s);
        if (s.nameLine === line && mark?.favorite && (this.store.favoriteShown(mark) || includeHiddenMine)) {
          hit = s;
        }
        walk(s.children);
      }
    };
    walk((await this.service.getSymbols(doc)).symbols);
    return hit ? this.symbolTarget(doc.uri, hit) : undefined;
  }

  private async resolveForWrite(node?: unknown): Promise<{ target: ResolvedTarget; hiddenMine?: boolean } | { outsideWorkspace: true } | undefined> {
    const n = node as NodeLike | undefined;
    if (n?.type === 'bookmark' && n.entry) {
      const b = this.store.bookmarksFor(n.entry.uri, { includeHidden: true }).find((x) => x.id === n.entry!.bookmark.id);
      return b
        ? { target: { kind: 'line', folder: n.entry.folder, uri: n.entry.uri, id: b.id, title: bookmarkTitle(b), number: b.number, color: b.color, tags: b.tags } }
        : undefined;
    }
    if (n?.type === 'favorite' && n.fav) {
      const t = this.symbolTarget(n.fav.uri, n.fav.mark);
      return t ? { target: t } : undefined;
    }
    if (n?.type === 'symbol' && n.uri && n.symbol) {
      const loc = this.store.locate(n.uri);
      if (!loc) {
        void vscode.window.showWarningMessage(vscode.l10n.t('Only files inside a workspace folder can be bookmarked.'));
        return { outsideWorkspace: true };
      }
      const key: MarkKey = { file: loc.rel, path: n.symbol.path, kind: n.symbol.kind };
      const existing = this.symbolTarget(n.uri, key);
      if (existing) {
        return { target: existing };
      }
      const mark = this.store.get(n.uri, key);
      return {
        target: {
          pending: true,
          kind: 'symbol',
          folder: loc.folder,
          uri: n.uri,
          key,
          line: n.symbol.nameLine,
          title: mark?.alias ?? n.symbol.name,
        },
      };
    }
    const at =
      n?.type === 'line' && n.uri && typeof (n as { line?: unknown }).line === 'number'
        ? { uri: n.uri, line: (n as { line: number }).line }
        : undefined;
    const editor = vscode.window.activeTextEditor;
    const doc = at ? await vscode.workspace.openTextDocument(at.uri) : editor?.document;
    if (!doc) {
      return undefined;
    }
    const line = at?.line ?? editor!.selection.active.line;
    if (line < 0 || line >= doc.lineCount) {
      return undefined;
    }
    const found = await this.atLine(doc, line, false, true);
    if (found) {
      return { target: found };
    }
    const loc = this.store.locate(doc.uri);
    if (!loc) {
      void vscode.window.showWarningMessage(vscode.l10n.t('Only files inside a workspace folder can be bookmarked.'));
      return { outsideWorkspace: true };
    }
    const hidden = await this.atLine(doc, line, true);
    if (hidden) {
      const tags = hidden.kind === 'line' ? this.store.bookmarksFor(doc.uri, { includeHidden: true }).find((b) => b.id === hidden.id) : this.store.get(doc.uri, hidden.key);
      return { target: this.store.inActiveSet(tags ?? {}) ? hidden : { ...hidden, join: true }, hiddenMine: true };
    }
    const sym = await this.bookmarks.symbolAtNameLine(doc, line);
    if (sym) {
      const key: MarkKey = { file: loc.rel, path: sym.path, kind: sym.kind };
      const mark = this.store.get(doc.uri, key);
      return {
        target: {
          pending: true,
          kind: 'symbol',
          folder: loc.folder,
          uri: doc.uri,
          key,
          line: sym.nameLine,
          title: mark?.alias ?? sym.name,
        },
      };
    }
    const lineText = doc.lineAt(line).text.trim();
    return {
      target: {
        pending: true,
        kind: 'line',
        folder: loc.folder,
        uri: doc.uri,
        rel: loc.rel,
        doc,
        line,
        title: lineText || vscode.l10n.t('Line {0}', line + 1),
      },
    };
  }

  private async commitTarget(
    t: ResolvedTarget,
    p: { number?: number | null; color?: string | null; tags?: string[] },
    options: { applyAutoNumber?: boolean; hiddenMine?: boolean } = {},
  ): Promise<void> {
    if (p.number !== undefined && p.number !== null) {
      for (const folder of vscode.workspace.workspaceFolders ?? []) {
        if (folder !== t.folder) {
          await this.store.update(folder, (d) => clearNumber(d, p.number!));
        }
      }
    }
    if (!t.pending) {
      const join = (d: Parameters<typeof setSymbolExtras>[0]) =>
        t.join ? this.bookmarks.tagIntoSet(d, t.kind === 'line' ? [t.id] : [], t.kind === 'symbol' ? [t.key] : []) : d;
      let ok: boolean;
      if (p.number !== undefined && p.number !== null) {
        const except = t.kind === 'line' ? { bookmarkId: t.id } : { key: t.key };
        ok = await this.store.update(t.folder, (d) => join(this.patch(clearNumber(d, p.number!, except), t, p)));
      } else {
        ok = await this.store.update(t.folder, (d) => join(this.patch(d, t, p)));
      }
      if (ok && t.join && this.store.activeSet && !options.hiddenMine) {
        noticeJoinedSet(this.store.activeSet);
      }
      if (options.hiddenMine) {
        this.bookmarks.notifyIfMineHidden();
      }
      return;
    }
    const num = p.number !== undefined ? (p.number ?? undefined) : options.applyAutoNumber ? autoNumbers(this.store, 1)[0] : undefined;
    if (t.kind === 'symbol') {
      await this.store.update(t.folder, (d) => {
        let next = num ? clearNumber(d, num) : d;
        next = setFavorite(next, t.key, true, t.line);
        if (p.tags?.length) {
          next = setTags(next, t.key, p.tags);
        }
        return setSymbolExtras(next, t.key, {
          ...(num !== undefined ? { number: num } : {}),
          ...(p.color !== undefined ? { color: p.color } : {}),
        });
      }, { joinSet: true });
    } else {
      const bm = await this.bookmarks.prepareBookmark(t.doc, t.rel, t.line);
      if (num !== undefined) {
        bm.number = num;
      }
      if (p.color) {
        bm.color = p.color;
      }
      if (p.tags?.length) {
        bm.tags = p.tags;
      }
      await this.store.update(t.folder, (d) => addBookmark(num ? clearNumber(d, num) : d, bm), { joinSet: true });
    }
    this.bookmarks.notifyIfMineHidden();
  }

  private patch(
    d: Parameters<typeof setSymbolExtras>[0],
    t: ExtrasTarget,
    p: { number?: number | null; color?: string | null; tags?: string[] },
  ) {
    if (t.kind === 'symbol') {
      let next = setSymbolExtras(d, t.key, p);
      if (p.tags !== undefined) {
        next = setTags(next, t.key, p.tags);
      }
      return next;
    }
    return updateBookmark(d, t.id, (b) => {
      if (p.number === null) {
        delete b.number;
      } else if (p.number !== undefined) {
        b.number = p.number;
      }
      if (p.color === null) {
        delete b.color;
      } else if (p.color !== undefined) {
        b.color = p.color;
      }
      if (p.tags !== undefined) {
        if (p.tags.length) {
          b.tags = p.tags;
        } else {
          delete b.tags;
        }
      }
      return b;
    });
  }

  private async confirmTake(n: number, t: ResolvedTarget, confirmed?: boolean): Promise<boolean> {
    const holder = this.store.numbered().get(n);
    if (!holder || sameTarget(holder, t)) {
      return true;
    }
    if (confirmed !== undefined) {
      return confirmed;
    }
    const yes = vscode.l10n.t('Move Number');
    const pick = await vscode.window.showWarningMessage(
      vscode.l10n.t('Number {0} is already used by "{1}" ({2}). Give it to this bookmark instead?', n, entryTitle(holder), entryWhere(holder)),
      { modal: true },
      yes,
    );
    return pick === yes;
  }

  async setNumber(node?: unknown, value?: number | 'next' | null, confirmed?: boolean): Promise<void> {
    const resolved = await this.resolveForWrite(node);
    if (!resolved) {
      return this.noBookmark();
    }
    if ('outsideWorkspace' in resolved) {
      return;
    }
    const t = resolved.target;
    const used = this.store.numbered();
    let n = value;
    if (n === undefined) {
      const free = nextFreeNumber(used.keys());
      type Item = vscode.QuickPickItem & { value: number | null };
      const items: Item[] = [];
      for (let i = 1; i <= 9; i++) {
        const holder = used.get(i);
        items.push({
          label: `${circled(i)}  ${i}`,
          description: holder ? (sameTarget(holder, t) ? vscode.l10n.t('this bookmark') : entryTitle(holder)) : i === free ? vscode.l10n.t('next free') : '',
          detail: holder && !sameTarget(holder, t) ? entryWhere(holder) : undefined,
          value: i,
        });
      }
      if (!t.pending && t.number) {
        items.push({ label: `$(close) ${vscode.l10n.t('Remove number')}`, value: null });
      }
      const pick = await vscode.window.showQuickPick(items, {
        title: vscode.l10n.t('Number for "{0}" (jump with {1})', t.title, goToNumberKeys()),
      });
      if (!pick) {
        return;
      }
      n = pick.value;
    }
    if (n === 'next') {
      if (!t.pending && t.number) {
        if (t.join) {
          await this.commitTarget(t, {}, { hiddenMine: resolved.hiddenMine });
        }
        return;
      }
      n = nextFreeNumber(used.keys()) ?? null;
      if (n === null) {
        void vscode.window.showInformationMessage(vscode.l10n.t('Numbers 1–9 are all used.'));
        return;
      }
    }
    if (n === null && t.pending) {
      return;
    }
    if (n !== null && !(await this.confirmTake(n, t, confirmed))) {
      return;
    }
    await this.commitTarget(t, { number: n }, { hiddenMine: resolved.hiddenMine });
  }

  async toggleNumber(n: number, confirmed?: boolean): Promise<void> {
    if (!(n >= 1 && n <= 9)) {
      return;
    }
    const resolved = await this.resolveForWrite(undefined);
    if (!resolved || 'outsideWorkspace' in resolved) {
      return;
    }
    const t = resolved.target;
    if (!t.pending && t.number === n) {
      await this.commitTarget(t, t.join ? {} : { number: null }, { hiddenMine: resolved.hiddenMine });
      return;
    }
    if (!(await this.confirmTake(n, t, confirmed))) {
      return;
    }
    await this.commitTarget(t, { number: n }, { hiddenMine: resolved.hiddenMine });
  }

  async goToNumber(n?: number): Promise<{ uri: vscode.Uri; line: number } | undefined> {
    const all = this.store.numbered();
    const set = this.store.activeSet;
    const used = new Map([...all].filter(([, e]) => this.store.inActiveSet(e.kind === 'line' ? e.bookmark : e.mark)));
    if (n === undefined) {
      if (!used.size && set && all.size) {
        void vscode.window.showInformationMessage(vscode.l10n.t('No numbered bookmarks in the bookmark set {0}.', set));
        return undefined;
      }
      if (!used.size) {
        void vscode.window.showInformationMessage(vscode.l10n.t('No numbered bookmarks yet. Press {0} on a line to add one.', setNumberKeys()));
        return undefined;
      }
      const pick = await vscode.window.showQuickPick(
        [...used.entries()]
          .sort(([a], [b]) => a - b)
          .map(([i, e]) => ({ label: `${circled(i)}  ${entryTitle(e)}`, description: entryWhere(e), i })),
        { title: vscode.l10n.t('Go to numbered bookmark') },
      );
      if (!pick) {
        return undefined;
      }
      n = pick.i;
    }
    const e = used.get(n);
    if (!e && set && all.has(n)) {
      void vscode.window.showInformationMessage(vscode.l10n.t('Bookmark {0} is not in the bookmark set {1}.', n, set));
      return undefined;
    }
    if (!e) {
      void vscode.window.showInformationMessage(vscode.l10n.t('No bookmark has number {0}. Press {1} on a line to set it.', n, setNumberKey(n)));
      return undefined;
    }
    if (e.kind === 'line') {
      if (e.bookmark.status === 'notOnBranch' || !this.store.isVisible(e.folder, e.bookmark)) {
        void vscode.window.showInformationMessage(vscode.l10n.t('Bookmark {0} is not on the current branch.', n));
        return undefined;
      }
      const ok = await jumpToBookmark({
        uri: e.uri,
        line: e.bookmark.line,
        file: e.bookmark.file,
        status: e.bookmark.status,
      });
      return ok ? { uri: e.uri, line: e.bookmark.line } : undefined;
    }
    const fav = this.favorites.all.find(
      (f) => f.folder === e.folder && f.mark.file === e.mark.file && f.mark.path === e.mark.path && f.mark.kind === e.mark.kind,
    );
    if (fav) {
      const ok = await this.openFavorite(fav);
      if (!ok) {
        return undefined;
      }
      const line = fav.symbol?.nameLine ?? fav.mark.line ?? 0;
      return { uri: e.uri, line };
    }
    const fallbackLine = e.mark.line ?? 0;
    const ok = await jumpToBookmark({ uri: e.uri, line: fallbackLine, file: e.mark.file });
    return ok ? { uri: e.uri, line: fallbackLine } : undefined;
  }

  async tour(direction: 1 | -1): Promise<TourStepResult | undefined> {
    const used = this.store.numbered();
    const steps: { number: number; entry: NumberedEntry; line: number }[] = [];
    for (const [num, entry] of [...used.entries()].sort(([a], [b]) => a - b)) {
      if (entry.kind === 'line') {
        if (!this.store.isShown(entry.folder, entry.bookmark)) {
          continue;
        }
        steps.push({ number: num, entry, line: entry.bookmark.line });
      } else {
        if (!this.store.favoriteShown(entry.mark)) {
          continue;
        }
        const fav = this.favorites.all.find(
          (f) => f.folder === entry.folder && f.mark.file === entry.mark.file && f.mark.path === entry.mark.path && f.mark.kind === entry.mark.kind,
        );
        const line = fav?.symbol?.nameLine ?? entry.mark.line ?? 0;
        steps.push({ number: num, entry, line });
      }
    }
    if (!steps.length) {
      this.lastTourStatus = undefined;
      const set = this.store.activeSet;
      const elsewhere = set && [...used.values()].some((e) => !this.store.inActiveSet(e.kind === 'line' ? e.bookmark : e.mark));
      void vscode.window.showInformationMessage(
        elsewhere
          ? vscode.l10n.t('No numbered bookmarks in the bookmark set {0}.', set)
          : vscode.l10n.t('No numbered bookmarks yet. Press {0} on a line to add one.', setNumberKeys()),
      );
      return undefined;
    }

    const editor = vscode.window.activeTextEditor;
    let curIdx = -1;
    if (editor) {
      const curUri = editor.document.uri.toString();
      const curLine = editor.selection.active.line;
      curIdx = steps.findIndex((s) => s.entry.uri.toString() === curUri && s.line === curLine);
    }
    if (curIdx === -1 && this.lastTourNumber !== undefined) {
      curIdx = steps.findIndex((s) => s.number === this.lastTourNumber);
    }

    const missingUris = new Set<string>();
    let firstMissing: string | undefined;
    let landedLine = 0;
    const found = await findAvailableTourStep(steps, curIdx, direction, async (step, index) => {
      const e = step.entry;
      const uriStr = e.uri.toString();
      if (missingUris.has(uriStr)) {
        return false;
      }
      const title = entryTitle(e);
      const status = vscode.l10n.t('Tour {0}/{1}: {2}', index + 1, steps.length, title);
      const setTourStatus = () => {
        this.lastTourStatus = status;
        vscode.window.setStatusBarMessage(`$(compass) ${status}`, 6000);
      };
      if (e.kind === 'line') {
        const ok = await jumpToBookmark(
          { uri: e.uri, line: e.bookmark.line, file: e.bookmark.file, status: e.bookmark.status },
          { silentMissing: true, afterJump: setTourStatus },
        );
        if (!ok) {
          missingUris.add(uriStr);
          firstMissing ??= e.bookmark.file;
          return false;
        }
        landedLine = e.bookmark.line;
        return true;
      }
      const fav = this.favorites.all.find(
        (f) => f.folder === e.folder && f.mark.file === e.mark.file && f.mark.path === e.mark.path && f.mark.kind === e.mark.kind,
      );
      if (fav) {
        const ok = await this.openFavorite(fav, { silentMissing: true });
        if (!ok) {
          missingUris.add(uriStr);
          firstMissing ??= e.mark.file;
          return false;
        }
        setTourStatus();
        landedLine = fav.symbol?.nameLine ?? fav.mark.line ?? 0;
        return true;
      }
      const fallbackLine = e.mark.line ?? 0;
      const ok = await jumpToBookmark(
        { uri: e.uri, line: fallbackLine, file: e.mark.file },
        { silentMissing: true, afterJump: setTourStatus },
      );
      if (!ok) {
        missingUris.add(uriStr);
        firstMissing ??= e.mark.file;
        return false;
      }
      landedLine = fallbackLine;
      return true;
    });

    if (!found) {
      this.lastTourStatus = undefined;
      if (firstMissing !== undefined) {
        notifyMissingBookmarkFile(firstMissing);
      }
      return undefined;
    }

    const { step, index: nextIdx } = found;
    const e = step.entry;
    this.lastTourNumber = step.number;
    const title = entryTitle(e);
    const hasNote = e.kind === 'line' ? Boolean(e.bookmark.note) : Boolean(e.mark.note);
    if (hasNote) {
      await this.beforeShowHover?.();
      await vscode.commands.executeCommand('editor.action.showHover').then(undefined, () => undefined);
    }
    return { number: step.number, index: nextIdx + 1, total: steps.length, title, uri: e.uri, line: landedLine, hasNote };
  }

  private colorItems(current: string | undefined, defaultLabel: string) {
    type Item = vscode.QuickPickItem & { value: string | null };
    const items: Item[] = PALETTE.map((c) => ({
      label: colorName(c.id),
      iconPath: new vscode.ThemeIcon('circle-filled', new vscode.ThemeColor(c.theme)),
      description: c.id === current ? vscode.l10n.t('current') : undefined,
      value: c.id,
    }));
    items.push({
      label: defaultLabel,
      iconPath: new vscode.ThemeIcon('circle-outline'),
      description: current ? undefined : vscode.l10n.t('current'),
      value: null,
    });
    return items;
  }

  async setColor(node?: unknown, value?: string | null): Promise<void> {
    const resolved = await this.resolveForWrite(node);
    if (!resolved) {
      return this.noBookmark();
    }
    if ('outsideWorkspace' in resolved) {
      return;
    }
    const t = resolved.target;
    let color = value;
    if (color === undefined) {
      const pick = await vscode.window.showQuickPick(this.colorItems(t.color, vscode.l10n.t('Default (tag color)')), {
        title: vscode.l10n.t('Color for "{0}"', t.title),
      });
      if (!pick) {
        return;
      }
      color = pick.value;
    }
    if (color !== null && !paletteColor(color)) {
      return;
    }
    await this.commitTarget(t, { color }, { applyAutoNumber: true, hiddenMine: resolved.hiddenMine });
  }

  async editTags(node?: unknown, value?: string): Promise<void> {
    const resolved = await this.resolveForWrite(node);
    if (!resolved) {
      return this.noBookmark();
    }
    if ('outsideWorkspace' in resolved) {
      return;
    }
    const t = resolved.target;
    const current = t.pending ? [] : (t.tags ?? []);
    const tags = value !== undefined ? parseTags(value) : await pickTags(this.store, current, vscode.l10n.t('Tags: {0}', t.title));
    if (tags === undefined) {
      return;
    }
    if (t.pending && tags.length === 0) {
      return;
    }
    if (!t.pending && t.join && tags.length === 0 && current.length === 0) {
      return;
    }
    await this.commitTarget(t, { tags }, { applyAutoNumber: true, hiddenMine: resolved.hiddenMine });
  }

  async setTagColor(arg?: unknown, value?: string | null): Promise<void> {
    const n = arg as NodeLike | undefined;
    let tag = typeof arg === 'string' ? arg : n?.by === 'tag' ? n.key : undefined;
    const all = [...new Set(allBookmarkItems(this.store, this.favorites).flatMap((i) => itemTags(i)))].sort();
    if (!tag) {
      if (!all.length) {
        void vscode.window.showInformationMessage(vscode.l10n.t('No tags yet. Add tags to bookmarks first.'));
        return;
      }
      const colors = this.store.tagColors();
      const pick = await vscode.window.showQuickPick(
        all.map((t) => {
          const c = paletteColor(colors.get(t));
          return {
            label: `#${t}`,
            iconPath: new vscode.ThemeIcon(c ? 'circle-filled' : 'circle-outline', c ? new vscode.ThemeColor(c.theme) : undefined),
            description: c ? colorName(c.id) : undefined,
            t,
          };
        }),
        { title: vscode.l10n.t('Set the color of which tag?') },
      );
      if (!pick) {
        return;
      }
      tag = pick.t;
    }
    let color = value;
    if (color === undefined) {
      const pick = await vscode.window.showQuickPick(this.colorItems(this.store.tagColors().get(tag), vscode.l10n.t('No color')), {
        title: vscode.l10n.t('Color for #{0}', tag),
      });
      if (!pick) {
        return;
      }
      color = pick.value;
    }
    if (color !== null && !paletteColor(color)) {
      return;
    }
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (!folders.length) {
      return;
    }
    let targets: readonly vscode.WorkspaceFolder[];
    if (color === null) {
      targets = folders.filter((f) => this.store.hasTagColor(f, tag!));
    } else {
      const withData = folders.filter((f) => this.store.hasData(f));
      targets = withData.length ? withData : [folders[0]];
    }
    for (const folder of targets) {
      await this.store.update(folder, (d) => setTagColor(d, tag!, color ?? undefined));
    }
  }

  private noBookmark(): void {
    void vscode.window.showInformationMessage(vscode.l10n.t('There is no bookmark on this line.'));
  }
}
