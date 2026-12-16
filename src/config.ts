import * as vscode from 'vscode';
import { ConfigReader, projectGlobsFrom, ruleAppliesTo, SECTION, Settings, settingsFrom } from './core/settings';
import { DetectionRule } from './detection/types';
import { parseStorageOverride, resolveStorageMode, StorageMode, WorkspaceStorageChoice } from './storage/storageMode';

export { DEFAULT_PROJECT_EXCLUDE, DEFAULT_PROJECT_INCLUDE, SECTION } from './core/settings';
export type { DetectionSource, Settings } from './core/settings';
export const WORKSPACE_STORAGE_KEY = 'storageMode';

export type { StorageMode, WorkspaceStorageChoice };

function vscodeReader(scope?: vscode.ConfigurationScope): ConfigReader {
  const cfg = vscode.workspace.getConfiguration(SECTION, scope);
  return <T>(key: string, fallback: T) => cfg.get<T>(key, fallback);
}

export function readSettings(scope?: vscode.ConfigurationScope): Settings {
  return settingsFrom(vscodeReader(scope));
}

export function settingStorageMode(): StorageMode {
  return vscode.workspace.getConfiguration(SECTION).get<StorageMode>('storage', 'file') === 'workspaceState' ? 'workspaceState' : 'file';
}

export function workspaceStorageOverride(workspaceState: vscode.Memento): StorageMode | undefined {
  return parseStorageOverride(workspaceState.get(WORKSPACE_STORAGE_KEY));
}

export function storageMode(workspaceState?: vscode.Memento): StorageMode {
  const override = workspaceState ? workspaceStorageOverride(workspaceState) : undefined;
  return resolveStorageMode(override, settingStorageMode());
}

export function projectGlobs(scope?: vscode.ConfigurationScope): { include: string; exclude: string[] } {
  return projectGlobsFrom(vscodeReader(scope));
}

export function templateDirs(scope?: vscode.ConfigurationScope): string[] {
  return vscode.workspace.getConfiguration(SECTION, scope).get<string[]>('django.templateDirs', []) ?? [];
}

export function ruleApplies(rule: DetectionRule, uri: vscode.Uri): boolean {
  return ruleAppliesTo(rule, vscode.workspace.asRelativePath(uri, false), uri.path);
}
