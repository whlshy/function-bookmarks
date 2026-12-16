import * as vscode from 'vscode';

const STATE_KEY = 'snapshots:v2';
const LEGACY_STATE_KEY = 'snapshots:v1';
const MAX_BRANCH_SNAPSHOTS = 10;
const PERSIST_DELAY_MS = 2000;

interface PersistedState {
  known?: Record<string, number[]>;
  branch?: Record<string, string>;
  snaps?: Record<string, Record<string, number[]>>;
}

export class FileSnapshots implements vscode.Disposable {
  private known = new Map<string, number[]>();
  private knownBranch = new Map<string, string>();
  private snaps = new Map<string, Map<string, number[]>>();
  private persistTimer: NodeJS.Timeout | undefined;
  private persisting: Promise<void> | undefined;

  constructor(private readonly state: vscode.Memento) {
    this.load();
  }

  dispose(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = undefined;
      void this.persist();
    }
  }

  async flush(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = undefined;
      await this.persist();
    }
    if (this.persisting) {
      await this.persisting;
    }
  }

  has(key: string): boolean {
    return this.known.has(key);
  }

  content(key: string): number[] | undefined {
    return this.known.get(key);
  }

  branchOf(key: string): string | undefined {
    return this.knownBranch.get(key);
  }

  remember(key: string, hashes: number[], branchId: string | undefined): void {
    this.known.set(key, hashes);
    if (branchId !== undefined) {
      this.knownBranch.set(key, branchId);
    }
    this.persistSoon();
  }

  setBranch(key: string, branchId: string): void {
    this.knownBranch.set(key, branchId);
    this.persistSoon();
  }

  branchSnapshot(key: string, branch: string): number[] | undefined {
    return this.snaps.get(key)?.get(branch);
  }

  saveBranch(key: string, branch: string, hashes: number[]): void {
    const m = this.snaps.get(key) ?? new Map<string, number[]>();
    m.delete(branch);
    m.set(branch, hashes);
    while (m.size > MAX_BRANCH_SNAPSHOTS) {
      m.delete(m.keys().next().value as string);
    }
    this.snaps.set(key, m);
    this.persistSoon();
  }

  branches(key: string): string[] {
    return [...(this.snaps.get(key)?.keys() ?? [])];
  }

  forgetBranches(names: string[], inScope?: (key: string) => boolean): void {
    let changed = false;
    for (const [k, m] of this.snaps) {
      if (inScope && !inScope(k)) {
        continue;
      }
      for (const n of names) {
        if (m.delete(n)) {
          changed = true;
        }
      }
    }
    if (changed) {
      this.persistSoon();
    }
  }

  rememberedBranches(inScope?: (key: string) => boolean): string[] {
    const out = new Set<string>();
    for (const [k, m] of this.snaps) {
      if (inScope && !inScope(k)) {
        continue;
      }
      for (const n of m.keys()) {
        out.add(n);
      }
    }
    return [...out];
  }

  move(fromKey: string, toKey: string): void {
    const content = this.known.get(fromKey);
    if (content) {
      this.known.set(toKey, content);
      this.known.delete(fromKey);
    }
    const b = this.knownBranch.get(fromKey);
    if (b !== undefined) {
      this.knownBranch.set(toKey, b);
      this.knownBranch.delete(fromKey);
    }
    const s = this.snaps.get(fromKey);
    if (s) {
      this.snaps.set(toKey, s);
      this.snaps.delete(fromKey);
    }
    this.persistSoon();
  }

  keys(): Set<string> {
    return new Set([...this.known.keys(), ...this.snaps.keys()]);
  }

  forget(key: string): void {
    this.known.delete(key);
    this.knownBranch.delete(key);
    this.snaps.delete(key);
  }

  persistSoon(): void {
    clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.persistTimer = undefined;
      void this.persist();
    }, PERSIST_DELAY_MS);
  }

  private load(): void {
    const saved = this.state.get<PersistedState>(STATE_KEY);
    const known = saved?.known ?? this.state.get<Record<string, number[]>>(LEGACY_STATE_KEY) ?? {};
    for (const [k, v] of Object.entries(known)) {
      if (Array.isArray(v)) {
        this.known.set(k, v);
      }
    }
    for (const [k, v] of Object.entries(saved?.branch ?? {})) {
      if (typeof v === 'string') {
        this.knownBranch.set(k, v);
      }
    }
    for (const [k, v] of Object.entries(saved?.snaps ?? {})) {
      if (v && typeof v === 'object') {
        this.snaps.set(k, new Map(Object.entries(v).filter(([, h]) => Array.isArray(h))));
      }
    }
  }

  private persist(): Promise<void> {
    const data: PersistedState = {
      known: Object.fromEntries(this.known),
      branch: Object.fromEntries(this.knownBranch),
      snaps: Object.fromEntries([...this.snaps].map(([k, m]) => [k, Object.fromEntries(m)])),
    };
    const p = Promise.resolve(this.state.update(STATE_KEY, data)).then(
      () => undefined,
      () => undefined,
    );
    this.persisting = p;
    void p.finally(() => {
      if (this.persisting === p) {
        this.persisting = undefined;
      }
    });
    return p;
  }
}
