import * as vscode from 'vscode';

const STATE_QUERY = 'searchQuery';
export const SEARCH_INPUT_CONTEXT = 'functionBookmarks.searchInputOpen';

export interface SearchBoxHandlers {
  onQuery(query: string): void;
  onEnter(): void | Promise<void>;
  onDown(): void | Promise<void>;
}

export class BookmarkSearchBox implements vscode.Disposable {
  private value: string;
  private input?: vscode.InputBox;
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly memento: vscode.Memento,
    private readonly handlers: SearchBoxHandlers,
  ) {
    this.value = memento.get<string>(STATE_QUERY, '');
  }

  get query(): string {
    return this.value;
  }

  get isOpen(): boolean {
    return !!this.input;
  }

  dispose(): void {
    this.close();
  }

  setQuery(value: string): void {
    if (this.input && this.input.value !== value) {
      this.input.value = value;
    }
    this.flush(value);
  }

  open(): void {
    if (this.input) {
      this.input.show();
      return;
    }
    const input = vscode.window.createInputBox();
    this.input = input;
    input.value = this.value;
    input.valueSelection = [this.value.length, this.value.length];
    input.placeholder = vscode.l10n.t('Search bookmarks (#tag, @source)');
    input.prompt = vscode.l10n.t('Confirm opens the first match · ↓ focuses the list · Cancel clears the search');
    input.onDidChangeValue((v) => {
      if (this.timer) {
        clearTimeout(this.timer);
      }
      this.timer = setTimeout(() => this.flush(v), 100);
    });
    input.onDidAccept(() => {
      this.flush(input.value);
      this.close();
      void this.handlers.onEnter();
    });
    input.onDidHide(() => {
      if (this.input === input) {
        this.flush(input.value);
        this.close();
      }
    });
    void vscode.commands.executeCommand('setContext', SEARCH_INPUT_CONTEXT, true);
    input.show();
  }

  async toList(): Promise<void> {
    if (this.input) {
      this.flush(this.input.value);
      this.close();
    }
    await this.handlers.onDown();
  }

  clearAndClose(): void {
    this.close();
    this.flush('');
  }

  close(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    const input = this.input;
    if (!input) {
      return;
    }
    this.input = undefined;
    void vscode.commands.executeCommand('setContext', SEARCH_INPUT_CONTEXT, false);
    input.hide();
    input.dispose();
  }

  private flush(value: string): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    if (value === this.value) {
      return;
    }
    this.value = value;
    void this.memento.update(STATE_QUERY, value);
    this.handlers.onQuery(value);
  }
}
