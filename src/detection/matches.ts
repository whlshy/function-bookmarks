export function execAt(re: RegExp, text: string, at: number): RegExpExecArray | null {
  re.lastIndex = at;
  return re.exec(text);
}

const DECORATED_RE = /^[ \t]*@[^\n]*(?=\n)/;

export function* matchesOf(re: RegExp, text: string, from = 0): Generator<RegExpExecArray> {
  let at = from;
  for (let m = execAt(re, text, at); m; m = execAt(re, text, at)) {
    at = m.index + Math.max(1, DECORATED_RE.exec(m[0])?.[0].length ?? m[0].length);
    yield m;
  }
}
