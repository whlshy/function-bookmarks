import * as vscode from 'vscode';
import { stripBom } from '../util/bom';
import { isManifestLocalizationMissing, NlsBundle, nlsLocaleCandidates } from '../util/manifestLocale';

async function readExtensionNls(extensionUri: vscode.Uri, fileName: string): Promise<NlsBundle | undefined> {
  try {
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.joinPath(extensionUri, fileName));
    const parsed: unknown = JSON.parse(stripBom(new TextDecoder().decode(bytes)));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as NlsBundle) : undefined;
  } catch {
    return undefined;
  }
}

export async function checkManifestLocale(context: vscode.ExtensionContext): Promise<void> {
  const language = vscode.env.language;
  const candidates = nlsLocaleCandidates(language);
  if (candidates.length === 0) {
    return;
  }

  let matchedTag: string | undefined;
  let localeNls: NlsBundle | undefined;
  for (const tag of candidates) {
    const bundle = await readExtensionNls(context.extensionUri, `package.nls.${tag}.json`);
    if (bundle) {
      matchedTag = tag;
      localeNls = bundle;
      break;
    }
  }
  if (!matchedTag || !localeNls) {
    return;
  }

  const defaultNls = await readExtensionNls(context.extensionUri, 'package.nls.json');
  if (!defaultNls) {
    return;
  }

  if (
    !isManifestLocalizationMissing({
      language,
      packageJSON: context.extension.packageJSON,
      defaultNls,
      localeBundles: { [matchedTag]: localeNls },
    })
  ) {
    return;
  }

  const reload = vscode.l10n.t('Reload Window');
  const pick = await vscode.window.showInformationMessage(
    vscode.l10n.t(
      'Function Bookmarks was just installed or updated, so its menus and commands are temporarily shown in English. Reload the window to restore the display language.',
    ),
    reload,
  );
  if (pick === reload) {
    await vscode.commands.executeCommand('workbench.action.reloadWindow');
  }
}
