/** 單一 `package.nls*.json` 條目的值（VS Code 允許純字串或含 `message` 的物件）。 */
export type NlsEntry = string | { message: string };

/** `package.nls*.json` 解析後的鍵值對。 */
export type NlsBundle = Readonly<Record<string, NlsEntry | undefined>>;

/** 檢查套件描述層語系是否生效所需的輸入資料。 */
export interface ManifestLocaleCheckInput {
  /** 目前編輯器介面語言（`vscode.env.language`）。 */
  language: string;
  /** 執行期實際載入的 `extension.packageJSON`。 */
  packageJSON: unknown;
  /** 英文預設語系檔 `package.nls.json` 的內容。 */
  defaultNls: NlsBundle;
  /** 可用的語系檔內容，鍵為小寫語系代碼（例如 `'zh-tw'`、`'zh'`）。 */
  localeBundles: Readonly<Record<string, NlsBundle | undefined>>;
}

interface ManifestProbe {
  key: string;
  actual: string | undefined;
}

const VIEW_CONTAINER_ID = 'functionBookmarks';
const TREE_VIEW_ID = 'functionBookmarks.tree';
const REFRESH_COMMAND_ID = 'functionBookmarks.refresh';

/** 依 VS Code 的語系查找順序，回傳應嘗試的 `package.nls.<tag>.json` 語系代碼清單（英文介面或無效語系回傳空陣列）。 */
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

/** 依 VS Code 的語系查找順序，從可用語系檔中選出第一個符合的語系檔。 */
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

/** 讀取字串欄位；也相容 VS Code 內部偶爾以 `{ value: string }` 表示的本地化字串。 */
function readString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value;
  }
  if (value && typeof value === 'object' && typeof (value as { value?: unknown }).value === 'string') {
    return (value as { value: string }).value;
  }
  return undefined;
}

/** 讀取 `package.nls*.json` 裡指定鍵的文字。 */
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

/** 是否為尚未替換的 `%key%` 佔位字串。 */
function isNlsPlaceholder(value: string): boolean {
  return /^%[^%]+%$/.test(value);
}

/** 從執行期 `packageJSON` 取出三個穩定且各語系皆有翻譯的描述層欄位。 */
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

/**
 * 判斷套件描述層（`package.nls.*.json`）是否因安裝／更新後熱重啟而未套用翻譯、誤落回英文。
 * 英文介面、沒有對應語系檔、已正確翻譯、含 `%key%` 佔位字串或無法判斷時皆回傳 `false`，避免誤報。
 */
export function isManifestLocalizationMissing(input: ManifestLocaleCheckInput): boolean {
  const localeBundle = resolveLocaleBundle(input.language, input.localeBundles);
  if (!localeBundle) {
    return false;
  }

  const probes = extractProbes(input.packageJSON);
  if (probes.length === 0) {
    return false;
  }

  // 若描述層仍保留原始 `%key%` 佔位字串，表示無法安全判斷，直接回傳沒問題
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
    // 只要有任何一個可判斷欄位不是英文預設值（例如已套用翻譯或為其他值），就不視為誤套英文
    if (probe.actual !== en) {
      return false;
    }
  }

  return evaluable > 0;
}
