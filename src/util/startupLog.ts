import * as vscode from 'vscode';

export interface StartupTiming {
  phase: string;
  ms: number;
  atMs: number;
}

export class StartupLog implements vscode.Disposable {
  private readonly t0 = performance.now();
  private readonly channel: vscode.OutputChannel;
  readonly timings: StartupTiming[] = [];

  constructor() {
    this.channel = vscode.window.createOutputChannel('Function Bookmarks');
  }

  dispose(): void {
    this.channel.dispose();
  }

  record(phase: string, ms: number): void {
    const rounded = Math.round(ms);
    const atMs = Math.round(performance.now() - this.t0);
    this.timings.push({ phase, ms: rounded, atMs });
    this.channel.appendLine(`[startup] ${phase}: ${rounded}ms (at +${atMs}ms)`);
  }

  async measure<T>(phase: string, fn: () => Promise<T> | T): Promise<T> {
    const start = performance.now();
    try {
      return await fn();
    } finally {
      this.record(phase, performance.now() - start);
    }
  }

  info(message: string): void {
    const atMs = Math.round(performance.now() - this.t0);
    this.channel.appendLine(`[startup] ${message} (at +${atMs}ms)`);
  }

  elapsed(): number {
    return Math.round(performance.now() - this.t0);
  }
}
