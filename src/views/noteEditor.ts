import * as path from 'path';
import * as vscode from 'vscode';
import { SECTION } from '../config';
import { MarkKey } from '../storage/marks';
import { uriKey } from '../util/uris';

interface Session {
  id: string;
  uri: vscode.Uri;
  gen: number;
  apply: (text: string) => Promise<void>;
}

export interface NoteTarget {
  id: string;
  title: string;
  subject: string;
  current?: string;
  apply: (text: string) => Promise<void>;
}

export const PREVIEW_NOTE_COMMAND = 'functionBookmarks.previewNote';

const IS_CURSOR = /cursor/i.test(vscode.env.appName);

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

  constructor(private readonly storageUri: vscode.Uri) {
    this.disposables.push(
      vscode.workspace.onDidSaveTextDocument((doc) => void this.onSave(doc)),
      vscode.workspace.onDidCloseTextDocument((doc) => void this.onClose(doc)),
      vscode.window.tabGroups.onDidChangeTabs((e) => this.onTabsChanged(e)),
    );
    this.cleanup = Promise.all([
      vscode.workspace.fs.delete(vscode.Uri.joinPath(storageUri, 'previews'), { recursive: true }).then(undefined, () => undefined),
      vscode.workspace.fs.delete(vscode.Uri.joinPath(storageUri, 'notes'), { recursive: true }).then(undefined, () => undefined),
    ]).then(() => undefined);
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
        uri = active[1].uri;
        reusingOpenTab = true;
      } else {
        if (active) {
          this.sessions.delete(active[0]);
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
        this.sessions.set(uriKey(uri), { id: target.id, uri, gen, apply: target.apply });
        let editor: vscode.TextEditor;
        try {
          editor = await vscode.window.showTextDocument(uri, { preview: false });
        } catch (err) {
          if (this.sessions.get(uriKey(uri))?.gen === gen) {
            this.sessions.delete(uriKey(uri));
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
        await session.apply(doc.getText());
        if (this.sessions.get(key)?.gen !== session.gen) {
          return;
        }
        this.sessions.delete(key);
        await this.finishUnlocked(doc.uri, key);
        if (!this.sessions.has(key)) {
          this.showSavedMessage(key);
        }
      });
    } else {
      await session.apply(doc.getText());
      if (this.sessions.get(key)?.gen === session.gen) {
        this.showSavedMessage(key);
      }
    }
  }

  private async onClose(doc: vscode.TextDocument): Promise<void> {
    const key = uriKey(doc.uri);
    const session = this.sessions.get(key);
    if (session && !this.hasOpenTab(doc.uri)) {
      this.sessions.delete(key);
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
