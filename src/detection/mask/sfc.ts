import { blank } from './common';

const OPEN_RE = /<(script|style)\b[^>]*>|<!--/gi;

export function maskSfc(text: string): string {
  const out = text.split('');
  OPEN_RE.lastIndex = 0;
  for (let m = OPEN_RE.exec(text); m; m = OPEN_RE.exec(text)) {
    if (m[0] === '<!--') {
      const end = text.indexOf('-->', m.index + 4);
      const stop = end < 0 ? text.length : end + 3;
      blank(out, text, m.index, stop);
      OPEN_RE.lastIndex = stop;
    } else {
      const close = new RegExp(`</${m[1]}[ \\t]*>`, 'ig');
      close.lastIndex = OPEN_RE.lastIndex;
      const c = close.exec(text);
      OPEN_RE.lastIndex = c ? c.index + c[0].length : text.length;
    }
  }
  return out.join('');
}
