import * as vscode from 'vscode';

interface GitRepository {
  rootUri: vscode.Uri;
  state: {
    HEAD?: { commit?: string; name?: string };
    onDidChange: vscode.Event<void>;
  };
}

interface GitApi {
  repositories: GitRepository[];
  onDidOpenRepository: vscode.Event<GitRepository>;
}

export function watchGitHead(onChange: () => void): vscode.Disposable {
  const disposables: vscode.Disposable[] = [];
  let disposed = false;
  const watchRepo = (repo: GitRepository) => {
    let last = headOf(repo);
    disposables.push(
      repo.state.onDidChange(() => {
        const now = headOf(repo);
        if (now !== last) {
          last = now;
          onChange();
        }
      }),
    );
  };
  void (async () => {
    try {
      const ext = vscode.extensions.getExtension<{ getAPI(v: 1): GitApi }>('vscode.git');
      if (!ext) {
        return;
      }
      const exports = ext.isActive ? ext.exports : await ext.activate();
      if (disposed) {
        return;
      }
      const api = exports.getAPI(1);
      api.repositories.forEach(watchRepo);
      disposables.push(api.onDidOpenRepository(watchRepo));
    } catch {
    }
  })();
  return new vscode.Disposable(() => {
    disposed = true;
    disposables.forEach((d) => d.dispose());
  });
}

function headOf(repo: GitRepository): string {
  const h = repo.state.HEAD;
  return `${h?.name ?? ''}@${h?.commit ?? ''}`;
}
