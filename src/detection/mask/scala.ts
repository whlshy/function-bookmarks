import { blank, blankComment, indexOfNext, slashCommentEnd } from './common';
import { maskStrings } from './interpolation';
import { ScalaXml } from './scalaXml';
import { SCALA_STRINGS } from './stringStyles';

const SCRIPT_HEADER_RE = /^#![^\n]*(?:(?:\n[^\n]*){0,20}?\n(?:::)?!#[^\n]*)?/;
const QUOTED_RE = /`[^`\n]*`|'(?:\\(?:u+[0-9A-Fa-f]{4}|[0-7]{1,3}|[^\n])|[^\\'\n])'/y;
const SPECIAL_RE = /["'`/<{}]/g;

export function maskScala(text: string): string {
  const out = text.split('');
  const maskStringAt = maskStrings(out, text, SCALA_STRINGS);
  const xml = new ScalaXml(text, out);
  const header = SCRIPT_HEADER_RE.exec(text)?.[0].length ?? 0;
  blankComment(out, text, 0, header);
  const afterSpecial = (i: number): number => {
    const comment = slashCommentEnd(text, i);
    if (comment !== undefined) {
      blankComment(out, text, i, comment);
      return comment;
    }
    QUOTED_RE.lastIndex = i;
    if (QUOTED_RE.test(text)) {
      blank(out, text, i + 1, QUOTED_RE.lastIndex - 1);
      return QUOTED_RE.lastIndex;
    }
    return maskStringAt(i) ?? xml.endAt(i) ?? i + 1;
  };
  for (let i = indexOfNext(SPECIAL_RE, text, header); i !== undefined; i = indexOfNext(SPECIAL_RE, text, i)) {
    i = afterSpecial(i);
  }
  return out.join('');
}
