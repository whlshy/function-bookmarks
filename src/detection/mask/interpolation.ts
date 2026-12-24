import { lineEndOffset } from '../lines';
import { blank, escapeStep, slashCommentEnd } from './common';

const MAX_NEST = 20;
const MAX_INTERPOLATION = 20_000;
const MAX_UNCLOSED = 200;
const CHARACTER_RE = /'(?:\\[^\n][^'\n]{0,8}|[^\\'\n])'/y;

export interface StringToken {
  kind: 'close' | 'text' | 'code';
  end: number;
}

export interface OpenedString {
  from: number;
  isMultiline: boolean;
  tokenAt(at: number): StringToken | undefined;
}

export interface CloserSearch {
  closer: string;
  from: number;
  found: number;
}

export interface Searches {
  last?: CloserSearch;
}

export interface StringStyle {
  hasFormats: boolean;
  hasCharacters: boolean;
  comments?: 'nested' | 'flat' | 'hash';
  openedAt(text: string, at: number, searches: Searches): OpenedString | undefined;
}

export function countAt(text: string, at: number, ch: string): number {
  let n = 0;
  while (text[at + n] === ch) {
    n++;
  }
  return n;
}

export function escapeAt(text: string, at: number): StringToken | undefined {
  return text[at] === '\\' ? { kind: 'text', end: at + escapeStep(text, at) } : undefined;
}

export function maskStrings(out: string[], text: string, style: StringStyle): (at: number) => number | undefined {
  const endAt = interpolatedStrings(text, style);
  return (at) => {
    const found = endAt(at);
    if (found) {
      blank(out, text, at + 1, found.isClosed ? found.end - 1 : found.end);
    }
    return found?.end;
  };
}

function interpolatedStrings(text: string, style: StringStyle): (at: number) => { end: number; isClosed: boolean } | undefined {
  let unclosed = 0;
  const searches: Searches = {};

  const commentEnd = (at: number): number | undefined => {
    if (style.comments === 'hash') {
      return text[at] === '#' ? lineEndOffset(text, at) : undefined;
    }
    return style.comments && slashCommentEnd(text, at, style.comments === 'nested');
  };

  const formatEnd = (from: number, nest: number): number | undefined => {
    for (let i = from; i < Math.min(text.length, from + MAX_INTERPOLATION); ) {
      if (text[i] === '}') {
        return i + 1;
      }
      const end = text[i] === '{' && nest < MAX_NEST ? codeEnd(i + 1, nest + 1) : i + 1;
      if (end === undefined) {
        return undefined;
      }
      i = end;
    }
    return undefined;
  };

  const codeEnd = (from: number, nest: number): number | undefined => {
    let depth = 0;
    for (let i = from; i < Math.min(text.length, from + MAX_INTERPOLATION); i++) {
      const ch = text[i];
      const comment = commentEnd(i);
      if (comment !== undefined) {
        i = comment - 1;
        continue;
      }
      if (depth === 0 && ')]}'.includes(ch)) {
        return i + 1;
      }
      if (depth === 0 && ch === ';') {
        return undefined;
      }
      if ('([{'.includes(ch)) {
        depth++;
      } else if (')]}'.includes(ch)) {
        depth--;
      } else if (style.hasFormats && depth === 0 && ch === ':' && text[i + 1] !== ':' && text[i - 1] !== ':') {
        return formatEnd(i + 1, nest);
      } else {
        CHARACTER_RE.lastIndex = i;
        const isCharacter = style.hasCharacters && ch === '\'' && CHARACTER_RE.test(text);
        i = (isCharacter ? CHARACTER_RE.lastIndex : (stringEnd(i, nest + 1)?.end ?? i + 1)) - 1;
      }
    }
    return undefined;
  };

  const stringEnd = (at: number, nest: number): { end: number; isClosed: boolean } | undefined => {
    const opened = style.openedAt(text, at, searches);
    if (!opened) {
      return undefined;
    }
    let i = opened.from;
    while (i < text.length) {
      const token = opened.tokenAt(i);
      if (token?.kind === 'close') {
        return { end: token.end, isClosed: true };
      }
      if (token?.kind === 'code' && nest < MAX_NEST && unclosed < MAX_UNCLOSED) {
        const end = codeEnd(token.end, nest);
        unclosed += end === undefined ? 1 : 0;
        i = end ?? token.end;
      } else if (token) {
        i = token.end;
      } else if (text[i] === '\n' && !opened.isMultiline) {
        break;
      } else {
        i++;
      }
    }
    return { end: opened.isMultiline ? text.length : lineEndOffset(text, at), isClosed: false };
  };

  return (at) => stringEnd(at, 0);
}
