import { lineEndOffset } from '../lines';
import { blankComment, indexOfNext, slashCommentEnd } from './common';
import { maskStrings } from './interpolation';
import { DART_STRINGS } from './stringStyles';

const SPECIAL_RE = /["'/]/g;

export function maskDart(text: string): string {
  const out = text.split('');
  const maskStringAt = maskStrings(out, text, DART_STRINGS);
  const header = text.startsWith('#!') ? lineEndOffset(text, 0) : 0;
  blankComment(out, text, 0, header);
  for (let i = indexOfNext(SPECIAL_RE, text, header); i !== undefined; i = indexOfNext(SPECIAL_RE, text, i)) {
    const comment = slashCommentEnd(text, i);
    if (comment !== undefined) {
      blankComment(out, text, i, comment);
    }
    i = comment ?? maskStringAt(i) ?? i + 1;
  }
  return out.join('');
}
