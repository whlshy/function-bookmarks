import type * as vscode from 'vscode';
import { emptyStore, parseStore, serializeStore, StoreData } from './marks';
import { mergeThreeWay } from './merge3way';

const UNSAVED_KEY = 'unsavedMarks:';

interface Unsaved {
  base: string;
  mine: string;
}

export class UnsavedChanges {
  constructor(private readonly state: vscode.Memento) {}

  async keep(folderKey: string, base: StoreData | undefined, mine: StoreData): Promise<void> {
    const unsaved: Unsaved = { base: serializeStore(base ?? emptyStore()), mine: serializeStore(mine) };
    await this.state.update(UNSAVED_KEY + folderKey, unsaved);
  }

  mergedInto(folderKey: string, disk: StoreData): StoreData {
    const unsaved = this.state.get<Partial<Unsaved>>(UNSAVED_KEY + folderKey);
    const base = typeof unsaved?.base === 'string' ? parseStore(unsaved.base) : undefined;
    const mine = typeof unsaved?.mine === 'string' ? parseStore(unsaved.mine) : undefined;
    return base && mine ? mergeThreeWay(base, mine, disk) : disk;
  }

  async forget(folderKey: string): Promise<void> {
    if (this.state.get(UNSAVED_KEY + folderKey) !== undefined) {
      await this.state.update(UNSAVED_KEY + folderKey, undefined);
    }
  }
}
