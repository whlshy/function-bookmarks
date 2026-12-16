export function closeUnclosedFences(md: string): string {
  let open: { char: '`' | '~'; len: number } | undefined;
  for (const rawLine of md.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (open) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1][0] === open.char && close[1].length >= open.len) {
        open = undefined;
      }
      continue;
    }
    const bt = /^ {0,3}(`{3,})[^`]*$/.exec(line);
    if (bt) {
      open = { char: '`', len: bt[1].length };
      continue;
    }
    const tilde = /^ {0,3}(~{3,}).*$/.exec(line);
    if (tilde) {
      open = { char: '~', len: tilde[1].length };
    }
  }
  if (!open) {
    return md;
  }
  const sep = md.endsWith('\n') ? '' : '\n';
  return `${md}${sep}${open.char.repeat(open.len)}`;
}
