export type NlsEntry = string | { message: string };

export type NlsBundle = Readonly<Record<string, NlsEntry | undefined>>;

export interface ManifestLocaleCheckInput {
  language: string;
  packageJSON: unknown;
  defaultNls: NlsBundle;
  localeBundles: Readonly<Record<string, NlsBundle | undefined>>;
}

interface ManifestProbe {
  key: string;
  actual: string | undefined;
}

const VIEW_CONTAINER_ID = 'functionBookmarks';
const TREE_VIEW_ID = 'functionBookmarks.tree';
const REFRESH_COMMAND_ID = 'functionBookmarks.refresh';

export function nlsLocaleCandidates(language: string): string[] {
  const normalized = language.trim().toLowerCase().replace(/_/g, '-');
  if (!normalized || normalized === 'en' || normalized.startsWith('en-')) {
    return [];
  }
  const parts = normalized.split('-');
  if (parts.some((p) => !/^[a-z0-9]+$/.test(p))) {
    return [];
  }
  const candidates: string[] = [];
  for (let i = parts.length; i >= 1; i--) {
    candidates.push(parts.slice(0, i).join('-'));
  }
  return candidates;
}

export function resolveLocaleBundle(
  language: string,
  localeBundles: Readonly<Record<string, NlsBundle | undefined>>,
): NlsBundle | undefined {
  const candidates = nlsLocaleCandidates(language);
  if (candidates.length === 0) {
    return undefined;
  }
  const byLower = new Map<string, NlsBundle>();
  for (const [k, v] of Object.entries(localeBundles)) {
    if (v) {
      byLower.set(k.toLowerCase().replace(/_/g, '-'), v);
    }
  }
  for (const tag of candidates) {
    const found = byLower.get(tag);
    if (found) {
      return found;
    }
  }
  return undefined;
}

function readString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  if (value && typeof value === 'object' && typeof (value as { value?: unknown }).value === 'string') {
    return (value as { value: string }).value;
  }
  return undefined;
}

function readNlsMessage(bundle: NlsBundle, key: string): string | undefined {
  const entry = bundle[key];
  if (typeof entry === 'string') {
    return entry;
  }
  if (entry && typeof entry === 'object' && typeof entry.message === 'string') {
    return entry.message;
  }
  return undefined;
}

function isNlsPlaceholder(value: string): boolean {
  return /^%[^%]+%$/.test(value);
}

function extractProbes(packageJSON: unknown): ManifestProbe[] {
  if (!packageJSON || typeof packageJSON !== 'object') {
    return [];
  }
  const pkg = packageJSON as {
    displayName?: unknown;
    contributes?: {
      views?: Record<string, unknown>;
      commands?: unknown;
    };
  };

  let treeViewName: string | undefined;
  const views = pkg.contributes?.views?.[VIEW_CONTAINER_ID];
  if (Array.isArray(views)) {
    const tree =
      views.find((v) => v && typeof v === 'object' && (v as { id?: unknown }).id === TREE_VIEW_ID) ?? views[0];
    if (tree && typeof tree === 'object') {
      treeViewName = readString((tree as { name?: unknown }).name);
    }
  }

  let refreshTitle: string | undefined;
  const commands = pkg.contributes?.commands;
  if (Array.isArray(commands)) {
    const refresh = commands.find(
      (c) => c && typeof c === 'object' && (c as { command?: unknown }).command === REFRESH_COMMAND_ID,
    );
    if (refresh && typeof refresh === 'object') {
      refreshTitle = readString((refresh as { title?: unknown }).title);
    }
  }

  return [
    { key: 'displayName', actual: readString(pkg.displayName) },
    { key: 'view.tree.name', actual: treeViewName },
    { key: 'command.refresh', actual: refreshTitle },
  ];
}

export function isManifestLocalizationMissing(input: ManifestLocaleCheckInput): boolean {
  const localeBundle = resolveLocaleBundle(input.language, input.localeBundles);
  if (!localeBundle) {
    return false;
  }

  const probes = extractProbes(input.packageJSON);
  if (probes.length === 0) {
    return false;
  }

  if (probes.some((p) => p.actual !== undefined && isNlsPlaceholder(p.actual))) {
    return false;
  }

  let evaluable = 0;
  for (const probe of probes) {
    if (!probe.actual) {
      continue;
    }
    const en = readNlsMessage(input.defaultNls, probe.key);
    const loc = readNlsMessage(localeBundle, probe.key);
    if (!en || !loc || isNlsPlaceholder(en) || isNlsPlaceholder(loc) || loc === en) {
      continue;
    }
    evaluable++;
    if (probe.actual !== en) {
      return false;
    }
  }

  return evaluable > 0;
}
