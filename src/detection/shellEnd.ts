import { endAt, matchesAt } from './bodyBrace';
import { lineEndOffset } from './lines';
import { escapeStep } from './mask/common';
import { MaskedText } from './maskedText';
import { allLetters } from './names';
import { casePattern, CLOSING_WORDS, isEsac, LINE_CONTINUES_RE, ShellCommands, ShellWord } from './shellCommands';

const BODY_RE = allLetters(/\s*(\{|\(|\[\[|(?:if|for|while|until|case|select)(?![\w.=/-]))/y);
const CLOSED_BY: Record<string, string> = { if: 'fi', case: 'esac', for: 'done', while: 'done', until: 'done', select: 'done' };
const QUOTES = '"\'`';
const HIDDEN_EXPANSION_RE = /\$(?:\{\s*\}|\[\s*\])/y;
const LITERAL_RE = /[^\s;&|()<>"'`$\\]+/y;
const REDIRECTED_RE = /[<>][&|]?[ \t]*$/;
const FILE_NUMBER_RE = /(?:\d+|\{[A-Za-z_]\w*(?:\[[^\]\n]*\])?\})[<>]/y;

function partSkipper(masked: string): (at: number) => number | undefined {
  const missing = new Set<string>();
  const quoteEnd = (at: number): number | undefined => {
    const quote = masked[at];
    const close = missing.has(quote) ? -1 : masked.indexOf(quote, at + 1);
    if (close === -1) {
      missing.add(quote);
    }
    return close === -1 ? undefined : close + 1;
  };
  return (at) => {
    if (masked[at] === '\\') {
      return at + escapeStep(masked, at);
    }
    return (QUOTES.includes(masked[at]) ? quoteEnd(at) : endAt(HIDDEN_EXPANSION_RE, masked, at)) ?? endAt(LITERAL_RE, masked, at);
  };
}

interface Block {
  at: number;
  keyword: string;
  closedBy: string;
  awaitsBody: boolean;
  takesBrace: boolean;
}

class Blocks {
  private readonly open: Block[] = [];
  private readonly waitingFor = new Map<string, number>();
  private closedIf: number | undefined;

  constructor(private readonly masked: string, private readonly ends: Map<number, number>) {}

  take({ word, isKeyword, isAfterClosing }: ShellWord, at: number): void {
    const last = this.open[this.open.length - 1];
    const closedIf = this.closedIf;
    this.closedIf = undefined;
    if (last?.awaitsBody && this.beginsBody(last, isKeyword ? word : '', isAfterClosing)) {
      return;
    }
    if (isKeyword && CLOSING_WORDS.has(word)) {
      this.close(word, at + word.length);
      return;
    }
    if (last?.awaitsBody && last.takesBrace !== isAfterClosing && !this.isRedirection(at)) {
      this.endAtLine(last, at);
    }
    if (!isKeyword) {
      return;
    }
    if (closedIf !== undefined && (word === 'else' || word === 'elif')) {
      this.begin({ at: closedIf, keyword: 'if', closedBy: 'fi', awaitsBody: true, takesBrace: word === 'else' });
    } else if (word === '{') {
      this.begin({ at, keyword: word, closedBy: '}', awaitsBody: false, takesBrace: false });
    } else if (word === 'do') {
      this.begin({ at, keyword: word, closedBy: 'done', awaitsBody: false, takesBrace: false });
    } else if (CLOSED_BY[word]) {
      this.begin({ at, keyword: word, closedBy: CLOSED_BY[word], awaitsBody: word !== 'case', takesBrace: word === 'for' || word === 'select' });
    }
  }

  private count(closedBy: string, change: number): void {
    this.waitingFor.set(closedBy, (this.waitingFor.get(closedBy) ?? 0) + change);
  }

  private begin(block: Block): void {
    this.open.push(block);
    this.count(block.closedBy, 1);
  }

  private beginsBody(block: Block, keyword: string, isAfterClosing: boolean): boolean {
    const isBrace = keyword === '{' && (block.takesBrace || isAfterClosing);
    if (!isBrace && keyword !== (block.keyword === 'if' ? 'then' : 'do')) {
      return false;
    }
    block.awaitsBody = false;
    if (isBrace) {
      this.count(block.closedBy, -1);
      block.closedBy = '}';
      this.count('}', 1);
    }
    return true;
  }

  private isRedirection(at: number): boolean {
    return REDIRECTED_RE.test(this.masked.slice(Math.max(0, at - 20), at)) || matchesAt(FILE_NUMBER_RE, this.masked, at);
  }

  private endAtLine(block: Block, at: number): void {
    this.open.pop();
    this.count(block.closedBy, -1);
    this.ends.set(block.at, this.masked.slice(0, lineEndOffset(this.masked, at)).trimEnd().length);
  }

  private close(keyword: string, end: number): void {
    while (this.waitingFor.get(keyword)) {
      const block = this.open.pop()!;
      this.count(block.closedBy, -1);
      if (block.closedBy === keyword) {
        this.ends.set(block.at, end);
        this.closedIf = keyword === '}' && block.keyword === 'if' ? block.at : undefined;
        return;
      }
    }
  }
}

function findEnds(masked: string): ReadonlyMap<number, number> {
  const ends = new Map<number, number>();
  const commands = new ShellCommands(masked);
  const skipPart = partSkipper(masked);
  const parens = [{ at: -1, blocks: new Blocks(masked, ends) }];
  for (let i = 0; i < masked.length; ) {
    const ch = masked[i];
    const startsPattern = commands.expectsPatternAt(i) && !/[\s\\]/.test(ch) && !isEsac(masked, i);
    const pattern = startsPattern ? casePattern(masked, i, skipPart) : undefined;
    if (startsPattern) {
      commands.patternEnds();
    }
    if (pattern) {
      i = pattern.close + 1;
    } else if (' \t\r<>'.includes(ch)) {
      commands.blank();
      i++;
    } else if ('\n;&|'.includes(ch)) {
      i = commands.operatorEnd(i);
    } else if (ch === '(') {
      commands.open(i);
      parens.push({ at: i++, blocks: new Blocks(masked, ends) });
    } else if (ch === ')') {
      commands.close();
      i++;
      if (parens.length > 1) {
        ends.set(parens.pop()!.at, i);
      }
    } else {
      const word = LINE_CONTINUES_RE.test(masked.slice(i, i + 3)) ? undefined : commands.wordAt(i);
      if (word) {
        parens[parens.length - 1].blocks.take(word, i);
      }
      i = skipPart(i) ?? i + 1;
    }
  }
  return ends;
}

const knownEnds = new WeakMap<MaskedText, ReadonlyMap<number, number>>();

export function findShellEnd(source: MaskedText, from: number): number {
  const { masked, closeOf } = source;
  BODY_RE.lastIndex = from;
  const opener = BODY_RE.exec(masked)?.[1];
  if (!opener) {
    return lineEndOffset(masked, from);
  }
  const start = BODY_RE.lastIndex - opener.length;
  if (opener === '{' || opener === '[[') {
    const close = closeOf(start);
    return close === undefined ? masked.length : close + 1;
  }
  const ends = knownEnds.get(source) ?? findEnds(masked);
  knownEnds.set(source, ends);
  return ends.get(start) ?? masked.length;
}
