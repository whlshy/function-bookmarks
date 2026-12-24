import { isNameChar } from '../names';

const MAX_EXPANSION = 2000;
const MAX_NEST = 8;
const MAX_UNCLOSED = 200;

const CLOSED_BY: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

function opensExpansion(text: string, at: number): boolean {
  return text[at] === '$' && (text[at + 1] === '{' || text[at + 1] === '[');
}

export class ShellExpansions {
  private unclosed = 0;

  constructor(private readonly text: string) {}

  expansionEnd(at: number, insideQuotes = false, nest = 0): number | undefined {
    const { text } = this;
    const open = text[at] === '$' ? at + 1 : at;
    if (opensExpansion(text, at)) {
      const close = this.closingBracket(open, insideQuotes, nest);
      return close === undefined ? undefined : close + 1;
    }
    if (text[open] !== '(' || text[open + 1] !== '(') {
      return undefined;
    }
    const inner = this.closingBracket(open + 1, insideQuotes, nest);
    return inner !== undefined && text[inner + 1] === ')' ? inner + 2 : undefined;
  }

  subscriptEnd(at: number): number | undefined {
    if (this.text[at] !== '[' || !isNameChar(this.text[at - 1])) {
      return undefined;
    }
    const close = this.closingBracket(at, false, 0);
    return close !== undefined && /^\+?=/.test(this.text.slice(close + 1, close + 3)) ? close + 1 : undefined;
  }

  private closingBracket(open: number, insideQuotes: boolean, nest: number): number | undefined {
    if (this.unclosed >= MAX_UNCLOSED) {
      return undefined;
    }
    const close = this.findClosing(open, insideQuotes, nest);
    this.unclosed += close === undefined ? 1 : 0;
    return close;
  }

  private quotedEnd(at: number, limit: number, nest: number): number | undefined {
    const { text } = this;
    const quote = text[at];
    for (let i = at + 1; i < limit; i++) {
      if (text[i] === '\\' && (quote !== '\'' || text[at - 1] === '$')) {
        i++;
      } else if (text[i] === quote) {
        return i + 1;
      } else if (quote === '"' && opensExpansion(text, i)) {
        const end = nest < MAX_NEST ? this.expansionEnd(i, true, nest + 1) : undefined;
        if (end === undefined) {
          return undefined;
        }
        i = end - 1;
      }
    }
    return undefined;
  }

  private findClosing(open: number, insideQuotes: boolean, nest: number): number | undefined {
    const { text } = this;
    const limit = Math.min(text.length, open + MAX_EXPANSION);
    const opener = text[open];
    const closer = CLOSED_BY[opener];
    let depth = 1;
    for (let i = open + 1; i < limit; i++) {
      const c = text[i];
      if (c === '\\') {
        i++;
      } else if (c === '"' || c === '`' || (c === '\'' && !insideQuotes)) {
        const end = this.quotedEnd(i, limit, nest);
        if (end === undefined) {
          return undefined;
        }
        i = end - 1;
      } else if (opensExpansion(text, i)) {
        const end = nest < MAX_NEST ? this.expansionEnd(i, insideQuotes, nest + 1) : undefined;
        if (end === undefined) {
          return undefined;
        }
        i = end - 1;
      } else if (c === opener && opener !== '{') {
        depth++;
      } else if (c === closer) {
        depth--;
        if (depth === 0) {
          return i;
        }
      }
    }
    return undefined;
  }
}
