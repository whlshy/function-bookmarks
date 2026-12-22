import { paletteColor } from '../bookmarks/decor';
import { BookmarkAnchor, LineBookmark } from '../bookmarks/model';
import { StoreData, validNumber } from '../storage/marks';
import { stripBom } from '../util/bom';

export const EXPORT_FORMAT = 'function-bookmarks/v1';

export interface ExportedBookmark {
  kind: 'line' | 'symbol';
  id: string;
  file: string;
  line: number;
  label?: string;
  tags?: string[];
  note?: string;
  path?: string;
  symbolKind?: string;
  author?: string;
  createdAt?: string;
  number?: number;
  color?: string;
  status?: ExportStatus;
  anchor?: BookmarkAnchor;
}

export interface ExportFile {
  format: string;
  exportedBy: string;
  exportedAt: string;
  repo?: { remote?: string; branch?: string; commit?: string };
  includesCode: boolean;
  files?: Record<string, { hashes: string }>;
  tagColors?: Record<string, string>;
  bookmarks: ExportedBookmark[];
}

export function pickTagColors(tags: Iterable<string>, colors: ReadonlyMap<string, string>): Record<string, string> | undefined {
  const out: [string, string][] = [];
  for (const tag of [...new Set(tags)].sort()) {
    const color = colors.get(tag);
    if (color && paletteColor(color)) {
      out.push([tag, color]);
    }
  }
  return out.length ? Object.fromEntries(out) : undefined;
}

function parseTagColors(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) {
    return undefined;
  }
  const entries = Object.entries(v).filter((e): e is [string, string] => !!e[0].trim() && typeof e[1] === 'string');
  return pickTagColors(entries.map(([tag]) => tag), new Map(entries));
}

export function encodeHashes(hashes: number[]): string {
  const buf = Buffer.alloc(hashes.length * 4);
  hashes.forEach((h, i) => buf.writeUInt32LE(h >>> 0, i * 4));
  return buf.toString('base64');
}

export function decodeHashes(text: string): number[] | undefined {
  try {
    const buf = Buffer.from(text, 'base64');
    if (buf.length % 4 !== 0) {
      return undefined;
    }
    const out: number[] = [];
    for (let i = 0; i < buf.length; i += 4) {
      out.push(buf.readUInt32LE(i));
    }
    return out;
  } catch {
    return undefined;
  }
}

export function normalizeRemote(url: string | undefined): string | undefined {
  if (!url) {
    return undefined;
  }
  let s = url.trim();
  const scp = /^[\w.-]+@([^:/]+):(.+)$/.exec(s);
  if (scp) {
    s = `${scp[1]}/${scp[2]}`;
  } else {
    s = s.replace(/^[a-z+]+:\/\//i, '').replace(/^[^@/]+@/, '');
  }
  return s.replace(/\.git$/i, '').replace(/\/+$/, '').toLowerCase();
}

function strings(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) {
    return undefined;
  }
  const out = v.filter((x): x is string => typeof x === 'string' && !!x.trim());
  return out.length ? out : undefined;
}

function parseAnchor(v: unknown): BookmarkAnchor | undefined {
  const a = v as Record<string, unknown> | undefined;
  if (!a || typeof a !== 'object' || typeof a.text !== 'string') {
    return undefined;
  }
  return {
    text: a.text,
    before: (Array.isArray(a.before) ? a.before : []).filter((x): x is string => typeof x === 'string'),
    after: (Array.isArray(a.after) ? a.after : []).filter((x): x is string => typeof x === 'string'),
    symbolPath: typeof a.symbolPath === 'string' ? a.symbolPath : undefined,
    symbolOffset: typeof a.symbolOffset === 'number' ? a.symbolOffset : undefined,
  };
}

export function parseExport(text: string): ExportFile | { error: 'json' | 'format' } {
  let raw: unknown;
  try {
    raw = JSON.parse(stripBom(text));
  } catch {
    return { error: 'json' };
  }
  const o = raw as Record<string, unknown>;
  if (!o || typeof o !== 'object' || typeof o.format !== 'string' || !o.format.startsWith('function-bookmarks/') || !Array.isArray(o.bookmarks)) {
    return { error: 'format' };
  }
  const bookmarks: ExportedBookmark[] = [];
  for (const item of o.bookmarks as unknown[]) {
    const b = item as Record<string, unknown>;
    if (!b || typeof b !== 'object' || typeof b.file !== 'string' || typeof b.line !== 'number' || b.line < 0) {
      continue;
    }
    const kind = b.kind === 'symbol' && typeof b.path === 'string' ? 'symbol' : 'line';
    const e: ExportedBookmark = {
      kind,
      id: typeof b.id === 'string' && b.id ? b.id : `${b.file}:${b.line}:${kind}`,
      file: b.file.replace(/\\/g, '/').replace(/^\/+/, ''),
      line: Math.floor(b.line),
    };
    if (typeof b.label === 'string' && b.label.trim()) {
      e.label = b.label;
    }
    const tags = strings(b.tags);
    if (tags) {
      e.tags = tags;
    }
    if (typeof b.note === 'string' && b.note.trim()) {
      e.note = b.note;
    }
    if (kind === 'symbol') {
      e.path = b.path as string;
      e.symbolKind = typeof b.symbolKind === 'string' ? b.symbolKind : 'function';
    }
    if (typeof b.author === 'string' && b.author.trim()) {
      e.author = b.author.trim();
    }
    if (typeof b.createdAt === 'string' && b.createdAt.trim()) {
      e.createdAt = b.createdAt.trim();
    }
    if (validNumber(b.number)) {
      e.number = b.number;
    }
    if (typeof b.color === 'string' && paletteColor(b.color)) {
      e.color = b.color;
    }
    if (typeof b.status === 'string' && (EXPORT_STATUSES as readonly string[]).includes(b.status)) {
      e.status = b.status as ExportStatus;
    }
    const anchor = parseAnchor(b.anchor);
    if (anchor) {
      e.anchor = anchor;
    }
    if (e.file && !e.file.split('/').includes('..')) {
      bookmarks.push(e);
    }
  }
  const files: Record<string, { hashes: string }> = {};
  if (o.files && typeof o.files === 'object') {
    for (const [f, v] of Object.entries(o.files as Record<string, unknown>)) {
      const h = (v as { hashes?: unknown } | undefined)?.hashes;
      if (typeof h === 'string') {
        files[f.replace(/\\/g, '/')] = { hashes: h };
      }
    }
  }
  const tagColors = parseTagColors(o.tagColors);
  const repo = o.repo as Record<string, unknown> | undefined;
  return {
    format: o.format,
    exportedBy: typeof o.exportedBy === 'string' && o.exportedBy.trim() ? o.exportedBy.trim() : '',
    exportedAt: typeof o.exportedAt === 'string' ? o.exportedAt : '',
    repo:
      repo && typeof repo === 'object'
        ? {
            remote: typeof repo.remote === 'string' ? repo.remote : undefined,
            branch: typeof repo.branch === 'string' ? repo.branch : undefined,
            commit: typeof repo.commit === 'string' ? repo.commit : undefined,
          }
        : undefined,
    includesCode: o.includesCode !== false,
    files,
    ...(tagColors ? { tagColors } : {}),
    bookmarks,
  };
}

export type ImportMode = 'replace' | 'merge';

export interface ImportExtras {
  usedNumbers?: Iterable<number>;
  tagColors?: Record<string, string>;
  coloredTags?: Iterable<string>;
  onNumbersSkipped?: (count: number) => void;
}

export function applyImport(data: StoreData, incoming: LineBookmark[], mode: ImportMode, extras: ImportExtras = {}): StoreData {
  const authors = new Set(incoming.map((b) => b.source?.author).filter((a): a is string => !!a));
  const existing = data.bookmarks ?? [];
  const kept = mode === 'replace' ? existing.filter((b) => !b.source || !authors.has(b.source.author)) : existing;

  const used = new Set<number>(extras.usedNumbers ?? []);
  for (const m of data.symbols) {
    if (m.favorite && m.number) {
      used.add(m.number);
    }
  }
  for (const b of kept) {
    if (b.number) {
      used.add(b.number);
    }
  }
  let skipped = 0;
  const claim = (n: number | undefined): number | undefined => {
    if (!n) {
      return undefined;
    }
    if (used.has(n)) {
      skipped++;
      return undefined;
    }
    used.add(n);
    return n;
  };
  const withNumber = (b: LineBookmark, n: number | undefined): LineBookmark => {
    const next = { ...b };
    if (n) {
      next.number = n;
    } else {
      delete next.number;
    }
    return next;
  };
  const addNew = (b: LineBookmark) => withNumber(b, claim(b.number));

  let bookmarks: LineBookmark[];
  if (mode === 'replace') {
    bookmarks = [...kept, ...incoming.map(addNew)];
  } else {
    const key = (b: LineBookmark) => `${b.source?.author}\u0000${b.source?.originalId}`;
    const byKey = new Map(incoming.map((b) => [key(b), b]));
    const matched = new Set<string>();
    const merged = existing.map((b) => {
      if (!b.source) {
        return b;
      }
      const k = key(b);
      const next = byKey.get(k);
      if (!next) {
        return b;
      }
      matched.add(k);
      const updated: LineBookmark = { ...next, id: b.id, positions: b.positions, scope: b.scope, homeBranch: b.homeBranch };
      if (b.color) {
        updated.color = b.color;
      }
      return withNumber(updated, b.number ?? claim(next.number));
    });
    bookmarks = [...merged, ...incoming.filter((b) => !matched.has(key(b))).map(addNew)];
  }

  const out: StoreData = { ...data, bookmarks };
  const colored = new Set(extras.coloredTags ?? []);
  const newColors = Object.entries(extras.tagColors ?? {}).filter(
    ([tag]) => !colored.has(tag) && !Object.prototype.hasOwnProperty.call(data.tagColors ?? {}, tag),
  );
  if (newColors.length) {
    out.tagColors = { ...(data.tagColors ?? {}), ...Object.fromEntries(newColors) };
  }
  if (skipped) {
    extras.onNumbersSkipped?.(skipped);
  }
  return out;
}

export function existingCounts(data: StoreData, authors: string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const b of data.bookmarks ?? []) {
    if (b.source && authors.includes(b.source.author)) {
      out.set(b.source.author, (out.get(b.source.author) ?? 0) + 1);
    }
  }
  return out;
}

export const EXPORT_STATUSES = ['lost', 'notOnBranch', 'missing', 'noFile'] as const;
export type ExportStatus = (typeof EXPORT_STATUSES)[number];

export function lastKnownCode(status: ExportStatus, anchor: BookmarkAnchor | undefined): string | undefined {
  return status === 'lost' && anchor?.text ? anchor.text : undefined;
}

export interface ExportRow {
  file: string;
  line: number;
  name: string;
  kind: 'line' | 'symbol';
  tags: string[];
  note?: string;
  code?: string;
  source?: string;
  status?: string;
}

function mdCell(s: string): string {
  return s.replace(/[|<]/g, '\\$&').replace(/\r?\n/g, '<br>');
}

export function toMarkdown(rows: ExportRow[], labels: { file: string; line: string; name: string; tags: string; note: string; code: string; source: string; fn: string; status: string }): string {
  const withCode = rows.some((r) => r.code !== undefined);
  const withSource = rows.some((r) => r.source);
  const withStatus = rows.some((r) => r.status);
  const head = [labels.file, labels.line, labels.name, labels.tags, labels.note, ...(withCode ? [labels.code] : []), ...(withSource ? [labels.source] : []), ...(withStatus ? [labels.status] : [])];
  const out = [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`];
  for (const r of rows) {
    const cells = [
      mdCell(r.file),
      String(r.line),
      mdCell(r.kind === 'symbol' ? `${r.name} (${labels.fn})` : r.name),
      mdCell(r.tags.map((t) => `#${t}`).join(' ')),
      mdCell(r.note ?? ''),
      ...(withCode ? [r.code ? `\`${r.code.replace(/`/g, "'").replace(/\|/g, '\\|')}\`` : ''] : []),
      ...(withSource ? [mdCell(r.source ?? '')] : []),
      ...(withStatus ? [mdCell(r.status ?? '')] : []),
    ];
    out.push(`| ${cells.join(' | ')} |`);
  }
  return out.join('\n') + '\n';
}

function csvQuote(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csvTextCell(s: string): string {
  return csvQuote(/^[=+\-@\t]/.test(s) ? `'${s}` : s);
}

export function toCsv(rows: ExportRow[], labels: { file: string; line: string; name: string; kind: string; tags: string; note: string; code: string; source: string; fn: string; lineKind: string; status: string }): string {
  const withCode = rows.some((r) => r.code !== undefined);
  const withStatus = rows.some((r) => r.status);
  const head = [labels.file, labels.line, labels.name, labels.kind, labels.tags, labels.note, ...(withCode ? [labels.code] : []), labels.source, ...(withStatus ? [labels.status] : [])];
  const out = [head.map(csvTextCell).join(',')];
  for (const r of rows) {
    out.push(
      [
        csvTextCell(r.file),
        csvQuote(String(r.line)),
        csvTextCell(r.name),
        csvTextCell(r.kind === 'symbol' ? labels.fn : labels.lineKind),
        csvTextCell(r.tags.map((t) => `#${t}`).join(' ')),
        csvTextCell(r.note ?? ''),
        ...(withCode ? [csvTextCell(r.code ?? '')] : []),
        csvTextCell(r.source ?? ''),
        ...(withStatus ? [csvTextCell(r.status ?? '')] : []),
      ].join(','),
    );
  }
  return '\uFEFF' + out.join('\r\n') + '\r\n';
}

export const GUIDE_MAX_FUNCTION_LINES = 30;
export const GUIDE_LINE_CONTEXT = 3;

export interface GuideSnippet {
  code: string;
  omittedLines: number;
}

export interface GuideEntry {
  number?: number;
  name: string;
  file: string;
  line: number;
  tags: string[];
  note?: string;
  source?: string;
  language?: string;
  snippet?: GuideSnippet;
  status?: ExportStatus;
}

export function sortGuideEntries<T extends { number?: number; file: string; line: number }>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const na = a.number ?? Number.MAX_SAFE_INTEGER;
    const nb = b.number ?? Number.MAX_SAFE_INTEGER;
    return na - nb || a.file.localeCompare(b.file) || a.line - b.line;
  });
}

export function extractFunctionSnippet(
  lines: string[],
  startLine: number,
  endLine: number,
  maxLines = GUIDE_MAX_FUNCTION_LINES,
): GuideSnippet | undefined {
  if (!lines.length || startLine < 0 || startLine >= lines.length) {
    return undefined;
  }
  const from = Math.max(0, startLine);
  const to = Math.min(lines.length - 1, Math.max(from, endLine));
  const total = to - from + 1;
  if (total <= maxLines) {
    return { code: lines.slice(from, to + 1).join('\n'), omittedLines: 0 };
  }
  return { code: lines.slice(from, from + maxLines).join('\n'), omittedLines: total - maxLines };
}

export function extractLineSnippet(
  lines: string[],
  line: number,
  context = GUIDE_LINE_CONTEXT,
): GuideSnippet | undefined {
  if (!lines.length || line < 0 || line >= lines.length) {
    return undefined;
  }
  const from = Math.max(0, line - context);
  const to = Math.min(lines.length - 1, line + context);
  return { code: lines.slice(from, to + 1).join('\n'), omittedLines: 0 };
}

function codeFence(code: string): string {
  let maxRun = 0;
  for (const m of code.matchAll(/`+/g)) {
    if (m[0].length > maxRun) {
      maxRun = m[0].length;
    }
  }
  return '`'.repeat(Math.max(3, maxRun + 1));
}

export function toGuideMarkdown(
  entries: GuideEntry[],
  options: {
    title: string;
    omittedLabel: (count: number) => string;
    warningLabel: (status: ExportStatus, hasCode: boolean) => string;
  },
): string {
  const ordered = sortGuideEntries(entries);
  const sections: string[] = [`# ${options.title}`];
  for (const e of ordered) {
    const parts: string[] = [];
    parts.push(`## ${e.number !== undefined ? `${e.number}. ` : ''}${e.name}`);
    if (e.status) {
      parts.push(`> ⚠ ${options.warningLabel(e.status, !!e.snippet?.code)}`);
    }
    const meta = [
      `\`${e.file}:${e.line}\``,
      e.tags.length ? e.tags.map((t) => `#${t}`).join(' ') : undefined,
      e.source ? `@${e.source}` : undefined,
    ]
      .filter(Boolean)
      .join(' · ');
    parts.push(meta);
    if (e.snippet && e.snippet.code.length > 0) {
      const fence = codeFence(e.snippet.code);
      const lang = e.language ?? '';
      parts.push(`${fence}${lang}\n${e.snippet.code}\n${fence}`);
      if (e.snippet.omittedLines > 0) {
        parts.push(`*${options.omittedLabel(e.snippet.omittedLines)}*`);
      }
    }
    if (e.note) {
      parts.push(e.note);
    }
    sections.push(parts.join('\n\n'));
  }
  return sections.join('\n\n') + '\n';
}
