import { lineEndOffset } from '../lines';
import { execAt } from '../matches';
import { blankComment, sharedBrace } from './common';

const DIRECTIVE_RE = /#[ \t]*([a-z]*)(?:[ \t]+(0|false)(?=[ \t]*(?:[\r\n]|\/[/*]|$)))?/y;
const OPENED_BY: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
const MAX_NEST = 50;

export type DirectiveStyle = 'continued' | 'one line';

interface Conditional {
  start: number;
  isOff: boolean;
  seen: Set<string>;
  openedBraces: number;
  unmatched: number[];
}

function startsLine(text: string, at: number): boolean {
  let i = at;
  while (i > 0 && (text[i - 1] === ' ' || text[i - 1] === '\t')) {
    i--;
  }
  return i === 0 || text[i - 1] === '\n';
}

function quoteClose(text: string, open: number): number | undefined {
  const lineEnd = lineEndOffset(text, open);
  for (let i = open + 1; i < lineEnd; i += text[i] === '\\' ? 2 : 1) {
    if (text[i] === text[open]) {
      return i;
    }
  }
  return undefined;
}

function continuedEnd(text: string, at: number): number {
  let inLineComment = false;
  let i = at;
  while (i < text.length) {
    if (text[i] === '\n') {
      if (text[i - 1] !== '\\' && !(text[i - 1] === '\r' && text[i - 2] === '\\')) {
        return i;
      }
    } else if (!inLineComment && text.startsWith('//', i)) {
      inLineComment = true;
    } else if (!inLineComment && text.startsWith('/*', i)) {
      const close = text.indexOf('*/', i + 2);
      i = close === -1 ? text.length : close + 1;
    } else if (!inLineComment && (text[i] === '"' || text[i] === '\'')) {
      i = quoteClose(text, i) ?? i;
    }
    i++;
  }
  return text.length;
}

function unmatchedBrackets(out: readonly string[], from: number, to: number): number[] {
  const opened: Record<string, number[]> = { '(': [], '[': [], '{': [] };
  const unmatched: number[] = [];
  for (let i = from; i < to; i++) {
    const ch = out[i];
    if (opened[ch]) {
      opened[ch].push(i);
    } else if (OPENED_BY[ch] && opened[OPENED_BY[ch]].pop() === undefined) {
      unmatched.push(i);
    }
  }
  return [...unmatched, ...opened['('], ...opened['['], ...opened['{']];
}

export class Directives {
  private readonly conditionals: Conditional[] = [];

  constructor(
    private readonly text: string,
    private readonly out: string[],
    private readonly style: DirectiveStyle,
  ) {}

  endAt(at: number): number | undefined {
    if (!startsLine(this.text, at)) {
      return undefined;
    }
    const [, word, off] = execAt(DIRECTIVE_RE, this.text, at)!;
    const end = this.style === 'continued' ? continuedEnd(this.text, at) : lineEndOffset(this.text, at);
    blankComment(this.out, this.text, at, end);
    if (word.startsWith('if')) {
      this.conditionals.push({ start: end, isOff: off !== undefined, seen: new Set(), openedBraces: 0, unmatched: [] });
    } else if (word.startsWith('el') || word === 'endif') {
      this.closeBranch(at);
      const conditional = this.conditionals[this.conditionals.length - 1];
      if (word === 'endif') {
        this.conditionals.pop();
      } else if (conditional) {
        Object.assign(conditional, { start: end, isOff: word === 'elif' && off !== undefined });
      }
    }
    return end;
  }

  private closeBranch(at: number): void {
    const conditional = this.conditionals[this.conditionals.length - 1];
    if (!conditional || this.conditionals.length > MAX_NEST) {
      return;
    }
    const { out } = this;
    const unmatched = unmatchedBrackets(out, conditional.start, at);
    if (conditional.isOff) {
      this.blankAll(unmatched);
      return;
    }
    const kinds = unmatched.map((i) => out[i]);
    const braces = kinds.filter((kind) => kind === '{').length;
    let depth = braces;
    unmatched.forEach((i, order) => {
      const isBrace = kinds[order] === '{';
      depth -= isBrace ? 1 : 0;
      if (conditional.seen.has(kinds[order])) {
        out[i] = isBrace ? sharedBrace(Math.min(depth, conditional.openedBraces - 1)) : ' ';
      }
    });
    conditional.openedBraces ||= braces;
    kinds.forEach((kind) => conditional.seen.add(kind));
    conditional.unmatched.push(...unmatched);
  }

  private blankAll(positions: readonly number[]): void {
    for (const i of positions) {
      this.out[i] = ' ';
    }
  }

  finish(): void {
    this.conditionals.forEach(({ unmatched }) => this.blankAll(unmatched));
  }
}
