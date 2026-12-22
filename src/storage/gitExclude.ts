export const BOOKMARKS_FILE = '.vscode/function-bookmarks.json';

const ANY_DEPTH_PATTERNS = new Set([
  `**/${BOOKMARKS_FILE}`,
  'function-bookmarks.json',
  '.vscode',
  '.vscode/',
  '**/.vscode',
  '**/.vscode/',
  '**/.vscode/*',
  '**/.vscode/**',
]);

function coveringPatternsFor(entry: string): Set<string> {
  const normalized = entry.replace(/\\/g, '/').replace(/^\/+/, '');
  const out = new Set<string>(ANY_DEPTH_PATTERNS);
  out.add(normalized);
  out.add(`/${normalized}`);
  out.add(`**/${normalized}`);
  const dir = normalized.includes('/') ? normalized.slice(0, normalized.lastIndexOf('/')) : '';
  if (dir) {
    out.add(dir);
    out.add(`${dir}/`);
    out.add(`/${dir}`);
    out.add(`/${dir}/`);
    out.add(`${dir}/*`);
    out.add(`/${dir}/*`);
    out.add(`${dir}/**`);
    out.add(`/${dir}/**`);
  }
  return out;
}

export function isCovered(content: string | undefined, entry = BOOKMARKS_FILE): boolean {
  if (!content) {
    return false;
  }
  const patterns = coveringPatternsFor(entry);
  let covered = false;
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    if (line.startsWith('!')) {
      if (patterns.has(line.slice(1))) {
        covered = false;
      }
      continue;
    }
    if (patterns.has(line)) {
      covered = true;
    }
  }
  return covered;
}

export function withExcludeEntry(content: string | undefined, entry = BOOKMARKS_FILE): string | undefined {
  const normalized = entry.replace(/\\/g, '/').replace(/^\/+/, '');
  if (isCovered(content, normalized)) {
    return undefined;
  }
  const base = content ?? '';
  const sep = base === '' || base.endsWith('\n') ? '' : '\n';
  return `${base}${sep}# Function Bookmarks: personal bookmarks, not committed\n${normalized}\n`;
}

export function parseGitDirFile(content: string): string | undefined {
  const m = /^gitdir:\s*(.+)\s*$/m.exec(content);
  return m ? m[1].trim() : undefined;
}
