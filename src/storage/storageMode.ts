import { createHash } from 'crypto';
import type * as vscode from 'vscode';
import { hasStoreData, serializeStore, StoreData } from './marks';

export type StorageMode = 'file' | 'workspaceState';

export type WorkspaceStorageChoice = StorageMode | 'setting';

export interface HandledOppositeSources {
  file?: Record<string, string>;
  workspaceState?: Record<string, string>;
}

export function parseStorageOverride(raw: unknown): StorageMode | undefined {
  return raw === 'file' || raw === 'workspaceState' ? raw : undefined;
}

export function resolveStorageMode(workspaceOverride: StorageMode | undefined, setting: StorageMode): StorageMode {
  return workspaceOverride ?? setting;
}

export function oppositeStorageMode(mode: StorageMode): StorageMode {
  return mode === 'file' ? 'workspaceState' : 'file';
}

export function hashStoreData(data: StoreData): string {
  return createHash('sha256').update(serializeStore(data)).digest('hex');
}

function bucketOf(state: unknown, mode: StorageMode): Record<string, string> | undefined {
  if (!state || typeof state !== 'object') {
    return undefined;
  }
  const raw = (state as Record<string, unknown>)[mode];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  return raw as Record<string, string>;
}

function cloneState(state: unknown): HandledOppositeSources {
  const next: HandledOppositeSources = {};
  const fileBucket = bucketOf(state, 'file');
  if (fileBucket && Object.keys(fileBucket).length) {
    next.file = { ...fileBucket };
  }
  const wsBucket = bucketOf(state, 'workspaceState');
  if (wsBucket && Object.keys(wsBucket).length) {
    next.workspaceState = { ...wsBucket };
  }
  return next;
}

export function isOppositeSourceHandled(
  state: HandledOppositeSources | undefined,
  mode: StorageMode,
  folderKey: string,
  sourceHash: string,
): boolean {
  return !!sourceHash && bucketOf(state, mode)?.[folderKey] === sourceHash;
}

export function markOppositeSourcesHandled(
  state: HandledOppositeSources | undefined,
  mode: StorageMode,
  hashes: Record<string, string>,
): HandledOppositeSources {
  const next = cloneState(state);
  const valid = Object.entries(hashes).filter(([, h]) => typeof h === 'string' && h.length > 0);
  if (!valid.length) {
    return next;
  }
  next[mode] = { ...(next[mode] ?? {}), ...Object.fromEntries(valid) };
  return next;
}

export function clearHandledOppositeSources(
  state: HandledOppositeSources | undefined,
  mode: StorageMode,
  folderKeys?: string[],
): HandledOppositeSources {
  const next = cloneState(state);
  if (!folderKeys) {
    delete next[mode];
    return next;
  }
  const bucket = next[mode];
  if (!bucket) {
    return next;
  }
  for (const k of folderKeys) {
    delete bucket[k];
  }
  if (!Object.keys(bucket).length) {
    delete next[mode];
  }
  return next;
}

const HANDLED_OPPOSITE_KEY = 'handledOppositeStorage';

export function hashesOfDataMap(dataMap: Map<string, StoreData>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [fkey, data] of dataMap) {
    if (hasStoreData(data)) {
      out[fkey] = hashStoreData(data);
    }
  }
  return out;
}

export class HandledOppositeRecords {
  constructor(private readonly state: vscode.Memento) {}

  isHandled(folderKey: string, mode: StorageMode, sourceHash: string): boolean {
    return isOppositeSourceHandled(this.state.get<HandledOppositeSources>(HANDLED_OPPOSITE_KEY), mode, folderKey, sourceHash);
  }

  async mark(mode: StorageMode, hashes: Record<string, string>): Promise<void> {
    if (!Object.keys(hashes).length) {
      return;
    }
    const cur = this.state.get<HandledOppositeSources>(HANDLED_OPPOSITE_KEY);
    await this.state.update(HANDLED_OPPOSITE_KEY, markOppositeSourcesHandled(cur, mode, hashes));
  }

  async clear(mode: StorageMode, folderKeys?: string[]): Promise<void> {
    const cur = this.state.get<HandledOppositeSources>(HANDLED_OPPOSITE_KEY);
    const next = clearHandledOppositeSources(cur, mode, folderKeys);
    if (JSON.stringify(next) === JSON.stringify(cur ?? {})) {
      return;
    }
    await this.state.update(HANDLED_OPPOSITE_KEY, next);
  }
}
