import * as vscode from 'vscode';
import { ensureBookmarksFileExcluded } from '../storage/gitExcludeFs';

export const SKILL_TARGETS = [
  { id: 'cursor', dir: '.cursor/skills/function-bookmarks', label: 'Cursor' },
  { id: 'claude', dir: '.claude/skills/function-bookmarks', label: 'Claude Code' },
  { id: 'agents', dir: '.agents/skills/function-bookmarks', label: 'Codex / other agents (.agents)' },
] as const;

export type SkillTargetId = (typeof SKILL_TARGETS)[number]['id'];

const CLI_NAME = 'scripts/fb.js';

export function renderSkill(template: string, skillDir: string, version: string): string {
  return template.replace(/\{\{CLI\}\}/g, `node ${skillDir}/${CLI_NAME}`).replace(/\{\{VERSION\}\}/g, version);
}

async function readBytes(uri: vscode.Uri): Promise<Uint8Array | undefined> {
  try {
    return await vscode.workspace.fs.readFile(uri);
  } catch {
    return undefined;
  }
}

function sameBytes(a: Uint8Array | undefined, b: Uint8Array): boolean {
  return !!a && a.length === b.length && a.every((v, i) => v === b[i]);
}

export class SkillSetup {
  constructor(private readonly context: vscode.ExtensionContext) {}

  private get version(): string {
    return String((this.context.extension.packageJSON as { version?: string }).version ?? '');
  }

  private async bundled(skillDir: string): Promise<{ skill: Uint8Array; cli: Uint8Array }> {
    const root = this.context.extensionUri;
    const template = new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root, 'media', 'skill', 'SKILL.md')));
    return {
      skill: new TextEncoder().encode(renderSkill(template, skillDir, this.version)),
      cli: await vscode.workspace.fs.readFile(vscode.Uri.joinPath(root, 'dist', 'cli.js')),
    };
  }

  async install(folder: vscode.WorkspaceFolder, skillDir: string): Promise<boolean> {
    const files = await this.bundled(skillDir);
    const base = vscode.Uri.joinPath(folder.uri, ...skillDir.split('/'));
    let wrote = false;
    for (const [rel, bytes] of [
      ['SKILL.md', files.skill],
      [CLI_NAME, files.cli],
    ] as const) {
      const uri = vscode.Uri.joinPath(base, ...rel.split('/'));
      if (sameBytes(await readBytes(uri), bytes)) {
        continue;
      }
      await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(uri, '..'));
      await vscode.workspace.fs.writeFile(uri, bytes);
      wrote = true;
    }
    return wrote;
  }

  async refreshInstalled(): Promise<number> {
    let updated = 0;
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      for (const t of SKILL_TARGETS) {
        const marker = vscode.Uri.joinPath(folder.uri, ...t.dir.split('/'), ...CLI_NAME.split('/'));
        if ((await readBytes(marker)) && (await this.install(folder, t.dir).catch(() => false))) {
          updated++;
        }
      }
    }
    return updated;
  }

  async run(options: { folder?: vscode.WorkspaceFolder; target?: SkillTargetId } = {}): Promise<{ folder: vscode.WorkspaceFolder; dir: string } | undefined> {
    const folder =
      options.folder ??
      ((vscode.workspace.workspaceFolders ?? []).length > 1
        ? await vscode.window.showWorkspaceFolderPick({ placeHolder: vscode.l10n.t('Set up the AI agent skill for which folder?') })
        : vscode.workspace.workspaceFolders?.[0]);
    if (!folder) {
      return undefined;
    }
    let target = SKILL_TARGETS.find((t) => t.id === options.target);
    if (!target) {
      const isCursor = /cursor/i.test(vscode.env.appName);
      const ordered = isCursor ? SKILL_TARGETS : [SKILL_TARGETS[1], SKILL_TARGETS[0], SKILL_TARGETS[2]];
      const pick = await vscode.window.showQuickPick(
        ordered.map((t, i) => ({
          label: t.label,
          description: t.dir,
          detail: i === 0 ? vscode.l10n.t('Recommended') : undefined,
          target: t,
        })),
        {
          title: vscode.l10n.t('Set Up AI Agent Skill'),
          placeHolder: vscode.l10n.t('Which AI agent do you use? Cursor also reads the other two folders.'),
        },
      );
      if (!pick) {
        return undefined;
      }
      target = pick.target;
    }
    await this.install(folder, target.dir);
    await ensureBookmarksFileExcluded(folder.uri, target.dir).catch(() => undefined);
    const open = vscode.l10n.t('Open SKILL.md');
    void vscode.window
      .showInformationMessage(
        vscode.l10n.t(
          'The AI agent can now read and add bookmarks: {0}. It runs with Node.js. The folder is only on your computer (added to .git/info/exclude).',
          target.dir,
        ),
        open,
      )
      .then((choice) => {
        if (choice === open) {
          void vscode.window.showTextDocument(vscode.Uri.joinPath(folder.uri, ...target!.dir.split('/'), 'SKILL.md'));
        }
      });
    return { folder, dir: target.dir };
  }
}
