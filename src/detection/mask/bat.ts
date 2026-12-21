import { blank } from './common';

function hasOddTrailingCaret(text: string, start: number, end: number): boolean {
  let k = end - 1;
  let count = 0;
  while (k >= start && text[k] === '^') {
    count++;
    k--;
  }
  return (count & 1) === 1;
}

export function maskBat(text: string): string {
  const out = text.split('');
  const n = text.length;
  let pos = 0;
  let inCont = false;

  while (pos < n) {
    const nl = text.indexOf('\n', pos);
    const end = nl === -1 ? n : nl;
    const cEnd = end > pos && text[end - 1] === '\r' ? end - 1 : end;

    if (inCont) {
      blank(out, text, pos, cEnd);
      inCont = hasOddTrailingCaret(text, pos, cEnd);
      pos = end + 1;
      continue;
    }

    let k = pos;
    while (k < cEnd && (text[k] === ' ' || text[k] === '\t')) {
      k++;
    }

    if (k < cEnd) {
      if (text[k] === ':' && text[k + 1] === ':') {
        blank(out, text, pos, cEnd);
        inCont = false;
      } else if (/^@?rem(?=[ \t.,;=+/]|$)/i.test(text.slice(k, Math.min(cEnd, k + 8)))) {
        blank(out, text, pos, cEnd);
        inCont = false;
      } else {
        inCont = hasOddTrailingCaret(text, pos, cEnd);
      }
    }

    pos = end + 1;
  }

  return out.join('');
}
