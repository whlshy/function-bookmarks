import * as path from 'path';
import * as vscode from 'vscode';
import { SECTION } from '../config';
import { SymbolKindName } from '../detection/types';
import { findMark, MarkKey, setNote, updateBookmark } from '../storage/marks';
import { MarkStore } from '../storage/store';
import { uriKey } from '../util/uris';

export type PersistedNoteTarget =
  | {
      kind: 'bookmark';
      folder: string;
      file: string;
      bookmarkId: string;
      title: string;
    }
  | {
      kind: 'symbol';
      folder: string;
      file: string;
      symbolKind: SymbolKindName;
      path: string;
      title: string;
      line?: number;
    };

interface PersistedNoteSession {
  id: string;
  uri: string;
  target: PersistedNoteTarget;
}

interface Session {
  id: string;
  uri: vscode.Uri;
  gen: number;
  apply: (text: string) => Promise<boolean>;
  persisted?: PersistedNoteTarget;
}

export interface NoteTarget {
  id: string;
  title: string;
  subject: string;
  current?: string;
  apply: (text: string) => Promise<boolean>;
  persisted?: PersistedNoteTarget;
}

export const PREVIEW_NOTE_COMMAND = 'functionBookmarks.previewNote';
const SESSIONS_STATE_KEY = 'noteEditor.sessions:v1';

const IS_CURSOR = /cursor/i.test(vscode.env.appName);

function normalizeNoteText(text: string): string | undefined {
  const v = text.replace(/\r\n/g, '\n').replace(/^\s*\n/, '').trimEnd();
  return v.trim() ? v : undefined;
}

function showDeletedBookmarkWarning(): void {
  void vscode.window.showWarningMessage(
    vscode.l10n.t('This bookmark was deleted. Your note has been kept in the editor.'),
  );
}

export async function applyNoteTarget(store: MarkStore, target: PersistedNoteTarget, text: string): Promise<boolean> {
  const targetFolderKey = uriKey(vscode.Uri.parse(target.folder));
  const folder = (vscode.workspace.workspaceFolders ?? []).find((f) => uriKey(f.uri) === targetFolderKey);
  if (!folder) {
    showDeletedBookmarkWarning();
    return false;
  }
  const nextNote = normalizeNoteText(text);
  let found = false;
  let unchanged = false;
  const updated =
    target.kind === 'bookmark'
      ? await store.update(folder, (d) => {
          const existing = (d.bookmarks ?? []).find((b) => b.id === target.bookmarkId);
          if (!existing) {
            return d;
          }
          found = true;
          if ((existing.note ?? undefined) === nextNote) {
            unchanged = true;
            return d;
          }
          return updateBookmark(d, target.bookmarkId, (b) => {
            if (nextNote) {
              b.note = nextNote;
            } else {
              delete b.note;
            }
            return b;
          });
        })
      : await store.update(folder, (d) => {
          const key: MarkKey = { file: target.file, path: target.path, kind: target.symbolKind };
          const existing = findMark(d, key);
          if (!existing) {
            return d;
          }
          found = true;
          if ((existing.note ?? undefined) === nextNote) {
            unchanged = true;
            return d;
          }
          return setNote(d, key, text, target.line);
        });
  if (!found) {
    if (store.isBroken(folder)) {
      return false;
    }
    showDeletedBookmarkWarning();
    return false;
  }
  return updated || unchanged;
}

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  }
  return h.toString(36).slice(0, 6);
}

function safeName(title: string): string {
  return title.replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 60) || 'note';
}

export function previewNoteLink(uri: vscode.Uri, key: Pick<MarkKey, 'path' | 'kind'>): string {
  const args = encodeURIComponent(JSON.stringify([{ uri: uri.toString(), path: key.path, kind: key.kind }]));
  return `[$(open-preview) ${vscode.l10n.t('Open in preview')}](command:${PREVIEW_NOTE_COMMAND}?${args})`;
}

export function bookmarkPreviewLink(uri: vscode.Uri, bookmarkId: string): string {
  const args = encodeURIComponent(JSON.stringify([{ uri: uri.toString(), bookmark: bookmarkId }]));
  return `[$(open-preview) ${vscode.l10n.t('Open in preview')}](command:${PREVIEW_NOTE_COMMAND}?${args})`;
}

export function trustPreviewLink(md: vscode.MarkdownString): vscode.MarkdownString {
  md.isTrusted = { enabledCommands: [PREVIEW_NOTE_COMMAND] };
  md.supportThemeIcons = true;
  return md;
}

export function isMarkdownPreviewTab(tab: vscode.Tab, uri: vscode.Uri): boolean {
  return (
    tab.input instanceof vscode.TabInputWebview &&
    tab.input.viewType.includes('markdown.preview') &&
    tab.label.includes(path.posix.basename(uri.path))
  );
}

export function saveShortcut(platform: NodeJS.Platform = process.platform): string {
  return platform === 'darwin' ? 'Cmd+S' : 'Ctrl+S';
}

export class NoteEditor implements vscode.Disposable {
  private sessions = new Map<string, Session>();
  private locks = new Map<string, Promise<void>>();
  private seq = 0;
  private disposables: vscode.Disposable[] = [];
  private statusHint: { key: string; handle: vscode.Disposable } | undefined;
  lastStatusMessage: string | undefined;
  readonly cleanup: Promise<void>;

  constructor(
    private readonly storageUri: vscode.Uri,
    private readonly state?: vscode.Memento,
    private readonly store?: MarkStore,
  ) {
    this.disposables.push(
      vscode.workspace.onDidSaveTextDocument((doc) => void this.onSave(doc)),
      vscode.workspace.onDidCloseTextDocument((doc) => void this.onClose(doc)),
      vscode.window.tabGroups.onDidChangeTabs((e) => this.onTabsChanged(e)),
    );
    const openKeys = this.openTextTabKeys();
    const keptKeys = this.restoreSessions(openKeys);
    this.cleanup = this.cleanupUnused(openKeys, keptKeys);
  }

  private openTextTabKeys(): Set<string> {
    const keys = new Set<string>();
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        if (tab.input instanceof vscode.TabInputText) {
          keys.add(uriKey(tab.input.uri));
        }
      }
    }
    return keys;
  }

  private isValidPersistedTarget(target: unknown): target is PersistedNoteTarget {
    if (!target || typeof target !== 'object') {
      return false;
    }
    const t = target as Record<string, unknown>;
    if (typeof t.folder !== 'string' || typeof t.file !== 'string' || typeof t.title !== 'string') {
      return false;
    }
    if (t.kind === 'bookmark') {
      return typeof t.bookmarkId === 'string';
    }
    if (t.kind === 'symbol') {
      return typeof t.symbolKind === 'string' && typeof t.path === 'string';
    }
    return false;
  }

  private restoreSessions(openKeys: Set<string>): Set<string> {
    const saved = this.state?.get<PersistedNoteSession[]>(SESSIONS_STATE_KEY, []) ?? [];
    const keptKeys = new Set<string>();
    if (!Array.isArray(saved) || !saved.length) {
      return keptKeys;
    }
    for (const entry of saved) {
      if (!entry || typeof entry.id !== 'string' || typeof entry.uri !== 'string' || !this.isValidPersistedTarget(entry.target)) {
        continue;
      }
      const uri = vscode.Uri.parse(entry.uri);
      const key = uriKey(uri);
      if (this.store && openKeys.has(key)) {
        const target = entry.target;
        this.sessions.set(key, {
          id: entry.id,
          uri,
          gen: ++this.seq,
          apply: (text) => applyNoteTarget(this.store!, target, text),
          persisted: target,
        });
        keptKeys.add(key);
      }
    }
    if (keptKeys.size !== saved.length) {
      this.persistSessions();
    }
    return keptKeys;
  }

  private persistSessions(): void {
    if (!this.state) {
      return;
    }
    const list: PersistedNoteSession[] = [];
    for (const s of this.sessions.values()) {
      if (s.persisted) {
        list.push({ id: s.id, uri: s.uri.toString(), target: s.persisted });
      }
    }
    void this.state.update(SESSIONS_STATE_KEY, list);
  }

  private async cleanupUnused(openKeys: Set<string>, keptKeys: Set<string>): Promise<void> {
    await vscode.workspace.fs
      .delete(vscode.Uri.joinPath(this.storageUri, 'previews'), { recursive: true })
      .then(undefined, () => undefined);
    const notesDir = vscode.Uri.joinPath(this.storageUri, 'notes');
    let entries: [string, vscode.FileType][];
    try {
      entries = await vscode.workspace.fs.readDirectory(notesDir);
    } catch {
      return;
    }
    await Promise.all(
      entries.map(async ([name]) => {
        const fileUri = vscode.Uri.joinPath(notesDir, name);
        const key = uriKey(fileUri);
        if (!keptKeys.has(key) && !openKeys.has(key)) {
          await vscode.workspace.fs.delete(fileUri, { recursive: true }).then(undefined, () => undefined);
        }
      }),
    );
  }

  dispose(): void {
    this.clearStatusHint();
    this.disposables.forEach((d) => d.dispose());
  }

  isNoteDocument(uri: vscode.Uri): boolean {
    return this.sessions.has(uriKey(uri));
  }

  private serialize<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const result = prev.catch(() => undefined).then(fn);
    const done = result.then(
      () => undefined,
      () => undefined,
    );
    this.locks.set(key, done);
    void done.finally(() => {
      if (this.locks.get(key) === done) {
        this.locks.delete(key);
      }
    });
    return result;
  }

  private hasOpenTab(uri: vscode.Uri): boolean {
    const key = uriKey(uri);
    return vscode.window.tabGroups.all
      .flatMap((g) => g.tabs)
      .some((t) => t.input instanceof vscode.TabInputText && uriKey(t.input.uri) === key);
  }

  private findSessionById(targetId: string): [string, Session] | undefined {
    for (const entry of this.sessions) {
      if (entry[1].id === targetId) {
        return entry;
      }
    }
    return undefined;
  }

  async open(target: NoteTarget): Promise<vscode.TextEditor> {
    await this.cleanup;
    const dir = vscode.Uri.joinPath(this.storageUri, 'notes');
    const id = hash(target.id);
    const defaultUri = vscode.Uri.joinPath(
      dir,
      `${vscode.l10n.t('Note')} - ${safeName(target.title)} (${id}).${IS_CURSOR ? 'markdown' : 'md'}`,
    );
    const defaultKey = uriKey(defaultUri);

    const existingById = this.findSessionById(target.id);
    const lockKey = existingById && this.hasOpenTab(existingById[1].uri) ? existingById[0] : defaultKey;

    return this.serialize(lockKey, async () => {
      let uri = defaultUri;
      let reusingOpenTab = false;
      const active = this.findSessionById(target.id);
      if (active && this.hasOpenTab(active[1].uri)) {
        active[1].apply = target.apply;
        if (target.persisted) {
          active[1].persisted = target.persisted;
          this.persistSessions();
        }
        uri = active[1].uri;
        reusingOpenTab = true;
      } else {
        if (active) {
          this.sessions.delete(active[0]);
          this.persistSessions();
          if (active[0] === lockKey) {
            await this.closeTabs(active[1].uri);
          } else {
            void this.finish(active[1].uri);
          }
        }
        await vscode.workspace.fs.createDirectory(dir);
        const desired = target.current ?? '';
        await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(desired));
        const gen = ++this.seq;
        this.sessions.set(uriKey(uri), { id: target.id, uri, gen, apply: target.apply, persisted: target.persisted });
        this.persistSessions();
        let editor: vscode.TextEditor;
        try {
          editor = await vscode.window.showTextDocument(uri, { preview: false });
        } catch (err) {
          if (this.sessions.get(uriKey(uri))?.gen === gen) {
            this.sessions.delete(uriKey(uri));
            this.persistSessions();
          }
          throw err;
        }
        const norm = (s: string) => s.replace(/\r\n/g, '\n');
        if (editor.document.isDirty || norm(editor.document.getText()) !== norm(desired)) {
          await vscode.commands.executeCommand('workbench.action.files.revert').then(undefined, () => undefined);
        }
        editor = await this.ensurePreviewAndFocus(editor, uri);
        this.showStatusHint(uriKey(uri), target.subject);
        return editor;
      }

      let editor = await vscode.window.showTextDocument(uri, { preview: false });
      editor = await this.ensurePreviewAndFocus(editor, uri);
      if (reusingOpenTab) {
        this.showStatusHint(uriKey(uri), target.subject);
      }
      return editor;
    });
  }

  private async ensurePreviewAndFocus(editor: vscode.TextEditor, uri: vscode.Uri): Promise<vscode.TextEditor> {
    const hasPreview = vscode.window.tabGroups.all.flatMap((g) => g.tabs).some((t) => isMarkdownPreviewTab(t, uri));
    if (!hasPreview) {
      await vscode.commands.executeCommand('markdown.showPreviewToSide', uri).then(undefined, () => undefined);
      await this.waitForPreviewTab(uri);
      return vscode.window.showTextDocument(editor.document, { viewColumn: editor.viewColumn, preview: false });
    }
    return editor;
  }

  private waitForPreviewTab(uri: vscode.Uri, timeoutMs = 250): Promise<void> {
    const has = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).some((t) => isMarkdownPreviewTab(t, uri));
    if (has()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        sub.dispose();
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      const sub = vscode.window.tabGroups.onDidChangeTabs(() => {
        if (has()) {
          done();
        }
      });
    });
  }

  private clearStatusHint(key?: string): void {
    if (this.statusHint && (!key || this.statusHint.key === key)) {
      this.statusHint.handle.dispose();
      this.statusHint = undefined;
    }
  }

  private showStatusHint(key: string, subject: string): void {
    this.clearStatusHint();
    const closeOnSave = this.closeOnSave();
    const msg = closeOnSave
      ? vscode.l10n.t('Editing note for {0} — save ({1}) to apply and close; save empty to delete', subject, saveShortcut())
      : vscode.l10n.t('Editing note for {0} — save ({1}) to apply; save empty to delete', subject, saveShortcut());
    this.lastStatusMessage = msg;
    this.statusHint = { key, handle: vscode.window.setStatusBarMessage(msg, 8000) };
  }

  private showSavedMessage(key: string): void {
    this.clearStatusHint(key);
    const msg = vscode.l10n.t('Note saved.');
    this.lastStatusMessage = msg;
    vscode.window.setStatusBarMessage(msg, 2000);
  }

  private closeOnSave(): boolean {
    return vscode.workspace.getConfiguration(SECTION).get<boolean>('notes.closeOnSave', true);
  }

  async preview(title: string, subtitle: string, note: string): Promise<vscode.Uri> {
    await this.cleanup;
    const dir = vscode.Uri.joinPath(this.storageUri, 'previews');
    await vscode.workspace.fs.createDirectory(dir);
    const uri = vscode.Uri.joinPath(dir, `${vscode.l10n.t('Note')} - ${safeName(title)} (${hash(subtitle)}).md`);
    const content = `# ${title}\n\n${subtitle}\n\n---\n\n${note}\n`;
    await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(content));
    await vscode.commands.executeCommand('markdown.showPreview', uri);
    return uri;
  }

  private async onSave(doc: vscode.TextDocument): Promise<void> {
    const key = uriKey(doc.uri);
    const session = this.sessions.get(key);
    if (!session) {
      return;
    }
    if (this.closeOnSave()) {
      await this.serialize(key, async () => {
        if (this.sessions.get(key)?.gen !== session.gen) {
          return;
        }
        let ok = false;
        try {
          ok = await session.apply(doc.getText());
        } catch {
          ok = false;
        }
        if (!ok || this.sessions.get(key)?.gen !== session.gen) {
          return;
        }
        this.sessions.delete(key);
        this.persistSessions();
        await this.finishUnlocked(doc.uri, key);
        if (!this.sessions.has(key)) {
          this.showSavedMessage(key);
        }
      });
    } else {
      let ok = false;
      try {
        ok = await session.apply(doc.getText());
      } catch {
        ok = false;
      }
      if (ok && this.sessions.get(key)?.gen === session.gen) {
        this.showSavedMessage(key);
      }
    }
  }

  private async onClose(doc: vscode.TextDocument): Promise<void> {
    const key = uriKey(doc.uri);
    const session = this.sessions.get(key);
    if (session && !this.hasOpenTab(doc.uri)) {
      this.sessions.delete(key);
      this.persistSessions();
      this.clearStatusHint(key);
      await this.finish(doc.uri);
    }
  }

  private onTabsChanged(e: vscode.TabChangeEvent): void {
    for (const tab of e.closed) {
      if (!(tab.input instanceof vscode.TabInputText)) {
        continue;
      }
      const uri = tab.input.uri;
      const key = uriKey(uri);
      if (!this.sessions.has(key) || this.hasOpenTab(uri)) {
        continue;
      }
      this.sessions.delete(key);
      this.persistSessions();
      this.clearStatusHint(key);
      void this.finish(uri);
    }
  }

  private finish(uri: vscode.Uri): Promise<void> {
    const key = uriKey(uri);
    return this.serialize(key, () => this.finishUnlocked(uri, key));
  }

  private async finishUnlocked(uri: vscode.Uri, key: string): Promise<void> {
    if (this.sessions.has(key)) {
      return;
    }
    await this.closeTabs(uri);
    if (this.sessions.has(key)) {
      return;
    }
    await vscode.workspace.fs.delete(uri).then(undefined, () => undefined);
  }

  private async closeTabs(uri: vscode.Uri): Promise<void> {
    const key = uriKey(uri);
    const tabs = vscode.window.tabGroups.all
      .flatMap((g) => g.tabs)
      .filter((t) => (t.input instanceof vscode.TabInputText && uriKey(t.input.uri) === key) || isMarkdownPreviewTab(t, uri));
    if (tabs.length) {
      await vscode.window.tabGroups.close(tabs, true);
    }
  }
}
