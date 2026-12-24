import { lineEndOffset } from '../lines';
import { blank } from './common';
import { maskStrings } from './interpolation';
import { PYTHON_STRINGS } from './stringStyles';

export function maskPython(text: string): string {
  const out = text.split('');
  const maskStringAt = maskStrings(out, text, PYTHON_STRINGS);
  for (let i = 0; i < text.length; ) {
    if (text[i] === '#') {
      const end = lineEndOffset(text, i);
      blank(out, text, i, end);
      i = end;
    } else {
      i = maskStringAt(i) ?? i + 1;
    }
  }
  return out.join('');
}
