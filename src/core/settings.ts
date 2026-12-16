import { mergeRules } from '../detection/engine';
import { BUILTIN_RULES, PROJECT_EXTENSIONS, PROJECT_FILENAMES, TEMPLATE_FILES_PLACEHOLDER } from '../detection/languages';
import { DetectionRule } from '../detection/types';
import { matchesAny } from '../util/paths';

export const SECTION = 'functionBookmarks';

export type ConfigReader = <T>(key: string, fallback: T) => T;

export type DetectionSource = 'rules' | 'languageServer' | 'both';

export interface Settings {
  source: DetectionSource;
  rules: DetectionRule[];
  followCursor: boolean;
}

export const DEFAULT_PROJECT_INCLUDE = PROJECT_FILENAMES.length
  ? `**/{${[...PROJECT_EXTENSIONS.map((e) => `*.${e}`), ...PROJECT_FILENAMES].join(',')}}`
  : `**/*.{${PROJECT_EXTENSIONS.join(',')}}`;
export const DEFAULT_PROJECT_EXCLUDE = [
  '**/node_modules/**',
  '**/.git/**',
  '**/.venv/**',
  '**/venv/**',
  '**/env/**',
  '**/__pycache__/**',
  '**/site-packages/**',
  '**/dist/**',
  '**/build/**',
  '**/out/**',
  '**/staticfiles/**',
  '**/.next/**',
  '**/coverage/**',
  '**/*.min.js',
  '**/target/**',
  '**/vendor/**',
  '**/obj/**',
  '**/.gradle/**',
  '**/Pods/**',
];

export function settingsFrom(get: ConfigReader): Settings {
  const templateFiles = get<string[]>('detection.templateFiles', ['**/templates/**']);
  const user = get<DetectionRule[]>('detection.rules', []);
  const disabled = get<string[]>('detection.disabledRules', ['html-id']);
  const templates = Array.isArray(templateFiles) ? templateFiles : ['**/templates/**'];
  const rules = mergeRules(BUILTIN_RULES, Array.isArray(user) ? user : [], Array.isArray(disabled) ? disabled : []).map((r) =>
    r.include?.includes(TEMPLATE_FILES_PLACEHOLDER)
      ? { ...r, include: r.include.flatMap((g) => (g === TEMPLATE_FILES_PLACEHOLDER ? templates : [g])) }
      : r,
  );
  const source = get<DetectionSource>('detection.source', 'rules');
  return {
    source: source === 'languageServer' || source === 'both' ? source : 'rules',
    rules,
    followCursor: get<boolean>('followCursor', true) !== false,
  };
}

export function projectGlobsFrom(get: ConfigReader): { include: string; exclude: string[] } {
  const include = get<string>('project.include', DEFAULT_PROJECT_INCLUDE);
  const exclude = get<string[]>('project.exclude', DEFAULT_PROJECT_EXCLUDE);
  return {
    include: typeof include === 'string' && include ? include : DEFAULT_PROJECT_INCLUDE,
    exclude: Array.isArray(exclude) ? exclude : DEFAULT_PROJECT_EXCLUDE,
  };
}

export function ruleAppliesTo(rule: DetectionRule, rel: string, fullPath: string): boolean {
  if (!rule.include || rule.include.length === 0) {
    return true;
  }
  return matchesAny(rule.include, rel) || matchesAny(rule.include, fullPath);
}

export function applicableRules(rules: DetectionRule[], languageId: string, rel: string, fullPath: string): DetectionRule[] {
  return rules.filter((r) => r.enabled !== false && r.languages.includes(languageId) && ruleAppliesTo(r, rel, fullPath));
}
