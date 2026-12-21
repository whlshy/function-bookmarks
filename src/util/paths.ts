import picomatch from 'picomatch';
import { EXT_LANGUAGE, FILENAME_LANGUAGE, FILENAME_PATTERNS } from '../detection/languages';

const filenamePatternMatchers = FILENAME_PATTERNS.map(({ pattern, language, beforeExtension }) => ({
  match: picomatch(pattern.toLowerCase(), { dot: true }),
  language,
  matchBeforeExtension: beforeExtension ? picomatch(pattern, { dot: true }) : undefined,
}));

const OBJC_LINE_RE =
  /^[ \t]*(?:#(?:import|include|define|pragma|if|ifdef|ifndef)\b|@(?:interface|implementation|protocol|property|synthesize|dynamic|class|end|import|autoreleasepool)\b|\/\/|\/\*|[-+][ \t]*\([^)\r\n]+\)|NS_ASSUME_NONNULL_BEGIN\b|FOUNDATION_EXPORT\b)/;
const MATLAB_LINE_RE = /^[ \t]*(?:%|function(?=[ \t\[])|classdef(?=[ \t(]))/;
const VB_CONTENT_RE =
  /^[ \t]*(?:VERSION[ \t]+\d+\.\d+(?:[ \t]+CLASS)?[ \t]*\r?$|Attribute[ \t]+VB_Name[ \t]*=|BEGIN[ \t]+VB\.(?:Form|MDIForm|UserControl|PropertyPage)\b|Option[ \t]+(?:Explicit|Base[ \t]+[01]|Compare[ \t]+(?:Binary|Text|Database))\b)/im;

function fileBase(filePath: string): string {
  const i = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return i === -1 ? filePath : filePath.slice(i + 1);
}

function sniffMContent(text: string): 'matlab' | 'objective-c' {
  const sample = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).slice(0, 8192);
  const lines = sample.split(/\r?\n/);
  let firstNonEmpty: string | undefined;
  let hasMatlab = false;
  let hasObjc = false;
  for (let i = 0; i < lines.length && i < 200; i++) {
    const line = lines[i];
    if (line.trim() === '') {
      continue;
    }
    if (firstNonEmpty === undefined) {
      firstNonEmpty = line;
      if (OBJC_LINE_RE.test(line)) {
        return 'objective-c';
      }
      if (MATLAB_LINE_RE.test(line)) {
        return 'matlab';
      }
    }
    if (OBJC_LINE_RE.test(line)) {
      hasObjc = true;
    } else if (MATLAB_LINE_RE.test(line)) {
      hasMatlab = true;
    }
  }
  if (hasObjc) {
    return 'objective-c';
  }
  if (hasMatlab) {
    return 'matlab';
  }
  return 'objective-c';
}

export function languageFromContent(ext: string, text: string): string | undefined {
  const lower = ext.toLowerCase();
  if (lower === '.m') {
    return sniffMContent(text);
  }
  if (lower === '.cls' || lower === '.frm') {
    const sample = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).slice(0, 8192);
    return VB_CONTENT_RE.test(sample) ? 'vba' : undefined;
  }
  return undefined;
}

export function mayResolveByContent(filePath: string): boolean {
  const base = fileBase(filePath).toLowerCase();
  return base.endsWith('.m') || base.endsWith('.cls') || base.endsWith('.frm');
}

function languageFromExtension(base: string, text: string | undefined): string | undefined {
  for (let dot = base.indexOf('.'); dot !== -1; dot = base.indexOf('.', dot + 1)) {
    const ext = base.slice(dot);
    if (text !== undefined && (ext === '.m' || ext === '.cls' || ext === '.frm')) {
      const sniffed = languageFromContent(ext, text);
      if (sniffed) {
        return sniffed;
      }
    }
    if (EXT_LANGUAGE[ext]) {
      return EXT_LANGUAGE[ext];
    }
  }
  return undefined;
}

export function languageForPath(filePath: string, text?: string): string | undefined {
  const base = fileBase(filePath).toLowerCase();
  if (!base) {
    return undefined;
  }
  if (FILENAME_LANGUAGE[base]) {
    return FILENAME_LANGUAGE[base];
  }
  const byExtension = languageFromExtension(base, text);
  if (byExtension === 'markdown') {
    return byExtension;
  }
  const name = fileBase(filePath);
  const byPattern = filenamePatternMatchers.find((p) => (byExtension ? p.matchBeforeExtension?.(name) : p.match(base)));
  return byPattern?.language ?? byExtension;
}

export function resolveDocumentLanguage(languageId: string, filePath: string, text?: string): string {
  if (languageId === 'plaintext') {
    return languageForPath(filePath, text) ?? languageId;
  }
  const base = fileBase(filePath).toLowerCase();
  if (languageId === 'php' && base.endsWith('.blade.php')) {
    return 'blade';
  }
  if (languageId === 'objective-c' && base.endsWith('.m') && text !== undefined) {
    return languageForPath(filePath, text) ?? languageId;
  }
  return languageId;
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
