import * as path from 'path';
import * as vscode from 'vscode';
import { FolderAwayError, readUnlessAway } from '../core/folderAway';
import { relativeUnder } from '../util/paths';
import { existsAt } from '../util/fileText';
import { isNotFound } from '../util/fsErrors';
import { uriKey } from '../util/uris';
import { BOOKMARKS_FILE, isCovered, parseGitDirFile, withExcludeEntry } from './gitExclude';

async function readText(uri: vscode.Uri, folder: vscode.Uri): Promise<string | undefined> {
  const read = async () => new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
  try {
    return await readUnlessAway(read, () => existsAt(folder), `${folder.path} is unavailable`);
  } catch (err) {
    if (isNotFound(err)) {
      return undefined;
    }
    throw err;
  }
}

function parentUri(uri: vscode.Uri): vscode.Uri | undefined {
  if (uri.scheme === 'file') {
    const cur = path.resolve(uri.fsPath);
    const parent = path.dirname(cur);
    return parent === cur ? undefined : vscode.Uri.file(parent);
  }
  const p = path.posix.dirname(uri.path);
  return p === uri.path ? undefined : uri.with({ path: p });
}

function resolveRelativeUri(base: vscode.Uri, target: string): vscode.Uri {
  if (base.scheme === 'file') {
    return vscode.Uri.file(path.resolve(base.fsPath, target));
  }
  const normalized = target.replace(/\\/g, '/');
  return normalized.startsWith('/')
    ? base.with({ path: path.posix.normalize(normalized) })
    : base.with({ path: path.posix.resolve(base.path, normalized) });
}

interface ResolvedGitRepo {
  repoRoot: vscode.Uri;
  commonGitDir: vscode.Uri;
}

async function kindOf(uri: vscode.Uri, folder: vscode.Uri): Promise<vscode.FileType> {
  try {
    return (await readUnlessAway(async () => vscode.workspace.fs.stat(uri), () => existsAt(folder), `${folder.path} is unavailable`)).type;
  } catch (err) {
    if (err instanceof FolderAwayError) {
      throw err;
    }
    return vscode.FileType.Unknown;
  }
}

async function gitDirOf(dir: vscode.Uri): Promise<vscode.Uri | undefined> {
  const dotGit = vscode.Uri.joinPath(dir, '.git');
  const kind = await kindOf(dotGit, dir);
  if (kind & vscode.FileType.Directory) {
    return dotGit;
  }
  const target = kind & vscode.FileType.File ? parseGitDirFile((await readText(dotGit, dir)) ?? '') : undefined;
  return target ? resolveRelativeUri(dir, target) : undefined;
}

async function resolveGitRepo(folder: vscode.Uri): Promise<ResolvedGitRepo | undefined> {
  for (let cur: vscode.Uri | undefined = folder; cur; cur = parentUri(cur)) {
    const gitDir = await gitDirOf(cur);
    if (gitDir) {
      const common = (await readText(vscode.Uri.joinPath(gitDir, 'commondir'), gitDir))?.trim();
      return { repoRoot: cur, commonGitDir: common ? resolveRelativeUri(gitDir, common) : gitDir };
    }
  }
  return undefined;
}

export async function ensureBookmarksFileExcluded(folder: vscode.Uri, fileInFolder = BOOKMARKS_FILE): Promise<'already' | 'added' | 'notGit'> {
  const repo = await resolveGitRepo(folder);
  if (!repo) {
    return 'notGit';
  }
  let cur: vscode.Uri | undefined = folder;
  while (cur) {
    const relFromCur = uriKey(cur) === uriKey(folder) ? '' : relativeUnder(cur.path, folder.path)?.replace(/\/+$/, '');
    const entryFromCur = relFromCur ? `${relFromCur}/${fileInFolder}` : fileInFolder;
    if (isCovered(await readText(vscode.Uri.joinPath(cur, '.gitignore'), cur), entryFromCur)) {
      return 'already';
    }
    if (uriKey(cur) === uriKey(repo.repoRoot)) {
      break;
    }
    cur = parentUri(cur);
  }
  const relFromRoot = uriKey(repo.repoRoot) === uriKey(folder) ? '' : relativeUnder(repo.repoRoot.path, folder.path)?.replace(/\/+$/, '');
  const entry = relFromRoot ? `${relFromRoot}/${fileInFolder}` : fileInFolder;
  const exclude = vscode.Uri.joinPath(repo.commonGitDir, 'info', 'exclude');
  const next = withExcludeEntry(await readText(exclude, repo.commonGitDir), entry);
  if (next === undefined) {
    return 'already';
  }
  await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(repo.commonGitDir, 'info'));
  await vscode.workspace.fs.writeFile(exclude, new TextEncoder().encode(next));
  return 'added';
}
