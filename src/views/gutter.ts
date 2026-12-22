import * as vscode from 'vscode';
import { DetectedSymbol } from '../detection/types';
import { MarkStore } from '../storage/store';
import { SymbolService } from '../symbols/symbolService';
import { uriKey } from '../util/uris';
import { bookmarkTitle } from '../bookmarks/commands';
import {
  circled,
  DEFAULT_COLOR,
  effectiveColor,
  GutterKind,
  gutterSvg,
  LOST_HEX,
  overviewRulerOptions,
  paletteColor,
  svgDataUri,
} from '../bookmarks/decor';
import { SECTION } from '../config';
import { closeUnclosedFences } from '../markdown/fences';
import { escapeMd } from '../util/markdown';
import { formatLocalDateTime } from '../util/time';
import { bookmarkPreviewLink, trustPreviewLink } from './noteEditor';

export { overviewRulerOptions } from '../bookmarks/decor';

const NOTE_RULER_COLOR = '#3794FF';

type LineKind = 'favorite' | 'note' | 'bookmark' | 'foreign' | 'label';

export class FavoriteGutter implements vscode.Disposable {
  private noteType: vscode.TextEditorDecorationType;
  private readonly labelType: vscode.TextEditorDecorationType;
  private readonly iconTypes = new Map<string, vscode.TextEditorDecorationType>();
  private readonly lines = new Map<string, Record<LineKind, number[]>>();
  private scrollbarMarker: unknown;
  private timer: NodeJS.Timeout | undefined;
  private disposables: vscode.Disposable[] = [];
  private disposed = false;
  private hiddenValue = false;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly service: SymbolService,
    private readonly store: MarkStore,
  ) {
    this.scrollbarMarker = this.readScrollbarMarker();
    this.noteType = this.createNoteType();
    this.labelType = vscode.window.createTextEditorDecorationType({
      after: {
        color: new vscode.ThemeColor('editorCodeLens.foreground'),
        fontStyle: 'italic',
        margin: '0 0 0 3em',
      },
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    });
    this.disposables.push(
      this.labelType,
      vscode.window.onDidChangeVisibleTextEditors(() => this.schedule(0)),
      store.onDidChange(() => this.schedule(0)),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.contentChanges.length && vscode.window.visibleTextEditors.some((ed) => ed.document === e.document)) {
          this.schedule();
        }
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        let redraw = false;
        if (e.affectsConfiguration(`${SECTION}.bookmarks.scrollbarMarker`)) {
          this.rebuildMarkerTypes();
          redraw = true;
        }
        if (e.affectsConfiguration(`${SECTION}.bookmarks.showLabelAtLineEnd`)) {
          redraw = true;
        }
        if (redraw) {
          this.schedule(0);
        }
      }),
    );
    this.schedule(0);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.noteType.dispose();
    this.iconTypes.forEach((t) => t.dispose());
    this.iconTypes.clear();
    this.disposables.forEach((d) => d.dispose());
    this.disposables = [];
  }

  private readScrollbarMarker(): unknown {
    return vscode.workspace.getConfiguration(SECTION).get<string>('bookmarks.scrollbarMarker', 'left');
  }

  private createNoteType(): vscode.TextEditorDecorationType {
    return vscode.window.createTextEditorDecorationType({
      gutterIconPath: vscode.Uri.joinPath(this.extensionUri, 'media', 'gutter-note.svg'),
      gutterIconSize: 'contain',
      ...overviewRulerOptions(this.scrollbarMarker, NOTE_RULER_COLOR),
    });
  }

  private rebuildMarkerTypes(): void {
    if (this.disposed) {
      return;
    }
    this.scrollbarMarker = this.readScrollbarMarker();
    this.noteType.dispose();
    this.iconTypes.forEach((t) => t.dispose());
    this.iconTypes.clear();
    this.noteType = this.createNoteType();
  }

  get hidden(): boolean {
    return this.hiddenValue;
  }

  set hidden(v: boolean) {
    this.hiddenValue = v;
    this.schedule(0);
  }

  get scrollbarMarkerSetting(): unknown {
    return this.scrollbarMarker;
  }

  get noteDecorationKey(): string {
    return this.noteType.key;
  }

  iconDecorationKeyAt(uri: vscode.Uri, line: number): string | undefined {
    const key = this.iconKeys.get(uriKey(uri))?.get(line);
    return key ? this.iconTypes.get(key)?.key : undefined;
  }

  linesFor(uri: vscode.Uri, kind: LineKind = 'favorite'): number[] {
    return this.lines.get(uriKey(uri))?.[kind] ?? [];
  }

  labelAt(uri: vscode.Uri, line: number): string | undefined {
    return this.labelTexts.get(uriKey(uri))?.get(line);
  }

  iconAt(uri: vscode.Uri, line: number): string | undefined {
    return this.iconKeys.get(uriKey(uri))?.get(line);
  }

  hoverAt(uri: vscode.Uri, line: number): string | undefined {
    return this.hoverTexts.get(uriKey(uri))?.get(line);
  }

  private labelTexts = new Map<string, Map<number, string>>();
  private iconKeys = new Map<string, Map<number, string>>();
  private hoverTexts = new Map<string, Map<number, string>>();

  schedule(delay = 300): void {
    if (this.disposed) {
      return;
    }
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => void this.update(), delay);
  }

  private iconType(kind: GutterKind, color: string, n: number | undefined): { key: string; type: vscode.TextEditorDecorationType } {
    const hex = kind === 'lost' ? LOST_HEX : (paletteColor(color)?.hex ?? paletteColor(DEFAULT_COLOR)!.hex);
    const key = `${kind}|${color}|${n ?? ''}`;
    let type = this.iconTypes.get(key);
    if (!type) {
      type = vscode.window.createTextEditorDecorationType({
        gutterIconPath: vscode.Uri.parse(svgDataUri(gutterSvg(kind, hex, n))),
        gutterIconSize: 'contain',
        ...overviewRulerOptions(this.scrollbarMarker, hex),
      });
      this.iconTypes.set(key, type);
    }
    return { key, type };
  }

  private clear(editor: vscode.TextEditor): void {
    editor.setDecorations(this.noteType, []);
    editor.setDecorations(this.labelType, []);
    this.iconTypes.forEach((t) => editor.setDecorations(t, []));
  }

  private seq = 0;
  private latest: Promise<void> = Promise.resolve();

  update(): Promise<void> {
    const p = this.render(++this.seq);
    this.latest = p;
    return p;
  }

  private async render(seq: number): Promise<void> {
    if (this.disposed) {
      return;
    }
    const showLabels = vscode.workspace.getConfiguration(SECTION).get<boolean>('bookmarks.showLabelAtLineEnd', true);
    const tagColors = this.store.tagColors();
    for (const editor of vscode.window.visibleTextEditors) {
      if (this.disposed) {
        return;
      }
      const uri = editor.document.uri;
      const fileKey = uriKey(uri);
      const forget = () => {
        this.labelTexts.delete(fileKey);
        this.iconKeys.delete(fileKey);
        this.hoverTexts.delete(fileKey);
      };
      if (!this.store.locate(uri) || this.hiddenValue) {
        forget();
        this.clear(editor);
        this.lines.set(fileKey, { favorite: [], note: [], bookmark: [], foreign: [], label: [] });
        continue;
      }
      const file = await this.service.getSymbols(editor.document);
      if (this.disposed) {
        return;
      }
      if (seq !== this.seq) {
        return this.latest;
      }
      forget();
      const lineCount = editor.document.lineCount;
      const byType = new Map<string, { type: vscode.TextEditorDecorationType; options: vscode.DecorationOptions[] }>();
      const fileLabels = new Map<number, string>();
      const fileIcons = new Map<number, string>();
      const fileHovers = new Map<number, string>();
      const add = (kind: GutterKind, color: string, n: number | undefined, option: vscode.DecorationOptions) => {
        const { key, type } = this.iconType(kind, color, n);
        const slot = byType.get(key) ?? { type, options: [] };
        slot.options.push(option);
        byType.set(key, slot);
        const line = option.range.start.line;
        fileIcons.set(line, key);
        if (option.hoverMessage instanceof vscode.MarkdownString) {
          fileHovers.set(line, option.hoverMessage.value);
        }
      };
      const result: Record<LineKind, number[]> = { favorite: [], note: [], bookmark: [], foreign: [], label: [] };
      const note: vscode.DecorationOptions[] = [];
      const labels: vscode.DecorationOptions[] = [];
      const addLabel = (line: number, text: string) => {
        if (!showLabels || line >= editor.document.lineCount) {
          return;
        }
        const end = editor.document.lineAt(line).range.end;
        labels.push({ range: new vscode.Range(end, end), renderOptions: { after: { contentText: text } } });
        result.label.push(line);
        fileLabels.set(line, text);
      };
      const walk = (list: DetectedSymbol[]) => {
        for (const s of list) {
          if (s.nameLine >= lineCount) {
            continue;
          }
          const mark = this.store.get(uri, s);
          if (mark && this.store.favoriteShown(mark)) {
            add('favorite', effectiveColor(mark, tagColors) ?? DEFAULT_COLOR, mark.number, { range: new vscode.Range(s.nameLine, 0, s.nameLine, 0) });
            result.favorite.push(s.nameLine);
            if (mark.number) {
              addLabel(s.nameLine, `${circled(mark.number)}${mark.alias ? ` ${mark.alias}` : ''}`);
            } else if (mark.alias) {
              addLabel(s.nameLine, mark.alias);
            }
          } else if (mark?.note && !mark.favorite) {
            note.push({ range: new vscode.Range(s.nameLine, 0, s.nameLine, 0) });
            result.note.push(s.nameLine);
          }
          walk(s.children);
        }
      };
      walk(file.symbols);
      for (const b of this.store.shownBookmarksFor(uri)) {
        if (b.line >= lineCount) {
          continue;
        }
        const text = editor.document.lineAt(b.line);
        const color = effectiveColor(b, tagColors) ?? DEFAULT_COLOR;
        const lost = b.status === 'lost';
        const kind: GutterKind = lost ? 'lost' : 'bookmark';
        (b.source ? result.foreign : result.bookmark).push(b.line);
        if (b.label || b.number || b.source) {
          const parts = [circled(b.number), b.label ?? (b.symbol ? bookmarkTitle(b) : ''), b.source ? `@${b.source.author}` : ''];
          addLabel(b.line, parts.filter(Boolean).join(' '));
        }
        if (!b.note && !b.source && !lost) {
          add(kind, color, b.number, { range: new vscode.Range(b.line, 0, b.line, 0) });
          continue;
        }
        const md = new vscode.MarkdownString();
        md.appendMarkdown(`**${escapeMd(bookmarkTitle(b))}**`);
        if (b.tags?.length) {
          md.appendMarkdown(`  ${b.tags.map((t) => `#${escapeMd(t)}`).join(' ')}`);
        }
        if (lost) {
          md.appendMarkdown(
            `\n\n${vscode.l10n.t('The bookmarked line could not be found (deleted, changed a lot, or inside a merge conflict). Put the cursor on the correct line and use Move Bookmark to Cursor.')}`,
          );
        }
        if (b.source) {
          md.appendMarkdown(`\n\n${vscode.l10n.t('From {0}', escapeMd(b.source.author))}`);
        }
        if (b.note) {
          md.appendMarkdown('\n\n---\n\n');
          md.appendMarkdown(closeUnclosedFences(b.note));
          md.appendMarkdown(`\n\n${bookmarkPreviewLink(uri, b.id)}`);
          trustPreviewLink(md);
        }
        const created = formatLocalDateTime(b.createdAt);
        if (created) {
          md.appendMarkdown(`\n\n${vscode.l10n.t('Created {0}', created)}`);
        }
        add(kind, color, b.number, {
          range: new vscode.Range(b.line, text.firstNonWhitespaceCharacterIndex, b.line, text.text.length),
          hoverMessage: md,
        });
      }
      if (fileLabels.size) {
        this.labelTexts.set(fileKey, fileLabels);
      }
      if (fileIcons.size) {
        this.iconKeys.set(fileKey, fileIcons);
      }
      if (fileHovers.size) {
        this.hoverTexts.set(fileKey, fileHovers);
      }
      this.lines.set(fileKey, result);
      editor.setDecorations(this.noteType, note);
      editor.setDecorations(this.labelType, labels);
      for (const [key, type] of this.iconTypes) {
        editor.setDecorations(type, byType.get(key)?.options ?? []);
      }
    }
  }
}
