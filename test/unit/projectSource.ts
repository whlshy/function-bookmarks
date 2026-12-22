import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';

export const ROOT = path.resolve(__dirname, '../../..');

export interface SourceFile {
  rel: string;
  text: string;
  ast: ts.SourceFile;
}

let listed: string[] | undefined;

function projectFiles(): string[] {
  if (!listed) {
    const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
    listed = [...new Set(out.split('\0'))].filter((f) => f && fs.existsSync(path.join(ROOT, f))).sort();
  }
  return listed;
}

export function files(pattern: RegExp): string[] {
  return projectFiles().filter((f) => pattern.test(f));
}

export function readText(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

export function parseText(rel: string, text: string): SourceFile {
  return { rel, text, ast: ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true) };
}

const parsed = new Map<string, SourceFile>();

export function parse(rel: string): SourceFile {
  let file = parsed.get(rel);
  if (!file) {
    file = parseText(rel, readText(rel));
    parsed.set(rel, file);
  }
  return file;
}

export function sources(): SourceFile[] {
  return files(/^src\/.*\.ts$/).map(parse);
}

export function visit(node: ts.Node, fn: (node: ts.Node) => void): void {
  fn(node);
  node.getChildren().forEach((c) => visit(c, fn));
}

export function where(file: SourceFile, pos: number): string {
  return `${file.rel}:${file.ast.getLineAndCharacterOfPosition(pos).line + 1}`;
}

export function commentsOf(file: SourceFile): { at: string; text: string }[] {
  const found = new Map<number, string>();
  const add = (ranges: ts.CommentRange[] | undefined) => ranges?.forEach((r) => found.set(r.pos, file.text.slice(r.pos, r.end)));
  visit(file.ast, (node) => {
    if (node.kind === ts.SyntaxKind.JsxText) {
      return;
    }
    add(ts.getLeadingCommentRanges(file.text, node.getFullStart()));
    add(ts.getTrailingCommentRanges(file.text, node.getEnd()));
  });
  return [...found].sort(([a], [b]) => a - b).map(([pos, text]) => ({ at: where(file, pos), text }));
}

export function resolveImport(from: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) {
    return undefined;
  }
  const base = path.posix.join(path.posix.dirname(from), specifier);
  return [`${base}.ts`, `${base}/index.ts`].find((f) => fs.existsSync(path.join(ROOT, f)));
}
