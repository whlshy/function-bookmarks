export function isNotFound(err: unknown): boolean {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return code === 'ENOENT' || code === 'FileNotFound';
}
