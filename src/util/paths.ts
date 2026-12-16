import picomatch from 'picomatch';
import { EXT_LANGUAGE, FILENAME_LANGUAGE, FILENAME_PATTERNS } from '../detection/languages';

const filenamePatternMatchers = FILENAME_PATTERNS.map(({ pattern, language }) => ({
  match: picomatch(pattern.toLowerCase(), { dot: true }),
  language,
}));

function fileBase(filePath: string): string {
  const i = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return i === -1 ? filePath : filePath.slice(i + 1);
}

export function languageForPath(filePath: string): string | undefined {
  const base = fileBase(filePath).toLowerCase();
  if (!base) {
    return undefined;
  }
  if (FILENAME_LANGUAGE[base]) {
    return FILENAME_LANGUAGE[base];
  }
  const m = /(\.[^./\\]+)$/.exec(base);
  if (m && EXT_LANGUAGE[m[1]]) {
    return EXT_LANGUAGE[m[1]];
  }
  return filenamePatternMatchers.find((p) => p.match(base))?.language;
}

const matcherCache = new Map<string, picomatch.Matcher>();

function matcher(pattern: string): picomatch.Matcher {
  let m = matcherCache.get(pattern);
  if (!m) {
    m = picomatch(pattern, { dot: true, nocase: process.platform === 'win32' });
    matcherCache.set(pattern, m);
  }
  return m;
}

export function matchesAny(patterns: string[], relativePath: string): boolean {
  const p = relativePath.replace(/\\/g, '/');
  return patterns.some((g) => matcher(g)(p));
}

export function normalizeDrive(uriPath: string): string {
  return uriPath.replace(/^\/([A-Za-z]):/, (_m, d: string) => `/${d.toLowerCase()}:`);
}

export function relativeUnder(basePath: string, targetPath: string): string | undefined {
  const base = normalizeDrive(basePath).replace(/\/+$/, '');
  const target = normalizeDrive(targetPath);
  if (!target.startsWith(`${base}/`)) {
    return undefined;
  }
  const rel = target.slice(base.length + 1);
  return rel && !rel.split('/').includes('..') ? rel : undefined;
}

export function dirnamePosix(rel: string): string {
  const i = rel.lastIndexOf('/');
  return i === -1 ? '' : rel.slice(0, i);
}

export function basenamePosix(rel: string): string {
  const i = rel.lastIndexOf('/');
  return i === -1 ? rel : rel.slice(i + 1);
}
