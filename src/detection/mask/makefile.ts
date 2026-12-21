import { blank } from './common';

function hasOddTrailingBackslash(text: string, start: number, end: number): boolean {
  let k = end - 1;
  let count = 0;
  while (k >= start && text[k] === '\\') {
    count++;
    k--;
  }
  return (count & 1) === 1;
}

function findUnescapedHash(text: string, start: number, end: number): number {
  for (let i = start; i < end; i++) {
    if (text[i] === '#') {
      let bs = 0;
      for (let k = i - 1; k >= start && text[k] === '\\'; k--) {
        bs++;
      }
      if ((bs & 1) === 0) {
        return i;
      }
    }
  }
  return -1;
}

const DEFINE_START = /^ *(?:(?:export|override|private)[ \t]+)*define[ \t]+\S/;
const ENDEF_LINE = /^ *endef(?=[ \t#]|$)/;
const CONDITIONAL_LINE = /^ *(?:ifeq|ifneq|ifdef|ifndef|else|endif)(?=[ \t(#]|$)/;

export function maskMakefile(text: string): string {
  const out = text.split('');
  const n = text.length;
  let pos = 0;
  let defineDepth = 0;
  let inCont = false;
  let inRecipeCont = false;

  while (pos < n) {
    const nl = text.indexOf('\n', pos);
    const end = nl === -1 ? n : nl;
    const cEnd = end > pos && text[end - 1] === '\r' ? end - 1 : end;
    const line = text.slice(pos, cEnd);

    if (inRecipeCont) {
      if (text[pos] !== '\t') {
        blank(out, text, pos, cEnd);
      }
      inRecipeCont = hasOddTrailingBackslash(text, pos, cEnd);
      pos = end + 1;
      continue;
    }

    if (defineDepth > 0) {
      if (ENDEF_LINE.test(line)) {
        defineDepth--;
        const hash = findUnescapedHash(text, pos, cEnd);
        if (hash !== -1) {
          blank(out, text, hash, cEnd);
        }
      } else if (DEFINE_START.test(line)) {
        defineDepth++;
        const hash = findUnescapedHash(text, pos, cEnd);
        if (hash !== -1) {
          blank(out, text, hash, cEnd);
        }
      } else {
        blank(out, text, pos, cEnd);
      }
      pos = end + 1;
      continue;
    }

    if (inCont) {
      blank(out, text, pos, cEnd);
      inCont = hasOddTrailingBackslash(text, pos, cEnd);
      pos = end + 1;
      continue;
    }

    if (text[pos] === '\t') {
      inRecipeCont = hasOddTrailingBackslash(text, pos, cEnd);
      pos = end + 1;
      continue;
    }

    if (CONDITIONAL_LINE.test(line)) {
      blank(out, text, pos, cEnd);
      inCont = hasOddTrailingBackslash(text, pos, cEnd);
      pos = end + 1;
      continue;
    }

    const hash = findUnescapedHash(text, pos, cEnd);
    const codeEnd = hash === -1 ? cEnd : hash;
    if (hash !== -1) {
      blank(out, text, hash, cEnd);
    }

    const codePart = text.slice(pos, codeEnd);
    if (hash !== -1 && codePart.trim() === '') {
      inCont = hasOddTrailingBackslash(text, pos, cEnd);
    } else {
      if (DEFINE_START.test(codePart)) {
        defineDepth++;
        inCont = false;
      } else {
        inCont = hash === -1 && hasOddTrailingBackslash(text, pos, cEnd);
      }
    }

    pos = end + 1;
  }

  return out.join('');
}
