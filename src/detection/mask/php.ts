import { blank } from './common';
import { C_FAMILY, maskCFamilyInto } from './cFamily';

export function maskPhp(text: string): string {
  const out = text.split('');
  const open = /<\?(?:php\b|=)?/gi;
  let pos = 0;
  while (pos < text.length) {
    open.lastIndex = pos;
    const m = open.exec(text);
    if (!m) {
      blank(out, text, pos, text.length);
      break;
    }
    blank(out, text, pos, m.index + m[0].length);
    const close = maskCFamilyInto(text, out, m.index + m[0].length, C_FAMILY.php!, true);
    pos = close + 2;
  }
  return out.join('');
}
