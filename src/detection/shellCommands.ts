import { endAt, matchesAt } from './bodyBrace';
import { allLetters } from './names';

type Place = 'command' | 'closing' | 'argument' | 'name' | 'parens' | 'subject' | 'in' | 'pattern' | 'loopName' | 'loopIn' | 'count' | 'coproc' | 'coprocName' | 'test' | 'list';

interface Frame {
  place: Place;
  placeAfter?: Place;
  openCases: number;
  isTestUnfinished?: boolean;
}

export interface ShellWord {
  word: string;
  isKeyword: boolean;
  isAfterClosing: boolean;
}

export const LINE_CONTINUES_RE = /^\\\r?\n/;
const WORD_RE = /[^\s;&|()<>"'`$\\]+/y;
const WORD_END = String.raw`(?:\\\r?\n)*(?:[\s;&|()<>]|$)`;
const WORD_END_RE = new RegExp(WORD_END, 'y');
const CLAUSE_END_RE = /;;&?|;[&|]/y;
const EMPTY_PARENS_RE = /\([ \t]*\)/y;
const PROCESS_SUBSTITUTION_RE = /(?:(?:^|[\s;&|(])=|[$<>])$/;
const ESAC_RE = new RegExp(`esac(?=${WORD_END})`, 'y');
const FUNCTION_LINE_RE = allLetters(/[ \t]*(?:(?:function[ \t]+)?[A-Za-z_][\w.:-]*[ \t]*\([ \t]*\)|function[ \t]+[^\s()]+[ \t]*\{[ \t]*\r?$)/my);
const COMMENT_LINES_RE = /(?:\s|#[^\n]*\n)*/y;
const LOOP_GOES_ON_RE = new RegExp(`(?:in|do|\\{)(?=${WORD_END})`, 'y');
const CASE_GOES_ON_RE = new RegExp(`in(?=${WORD_END})`, 'y');
const TEST_GOES_ON_RE = /&&|\|\||\]\]|\)/y;
const MAX_PATTERN = 2000;

const COMPOUND: ReadonlySet<string> = new Set(['if', 'case', 'for', 'while', 'until', 'select', '{', '[[']);
const BEFORE_COMMAND: ReadonlySet<string> = new Set(['if', 'then', 'else', 'elif', 'while', 'until', 'do', 'time', '-p', '!', '{']);
const AFTER_CLOSING: ReadonlySet<string> = new Set(['then', 'else', 'elif', 'do', '{', 'always']);
export const CLOSING_WORDS: ReadonlySet<string> = new Set(['fi', 'done', 'esac', '}']);
const PLACE_AFTER: ReadonlyMap<string, Place> = new Map([['case', 'subject'], ['for', 'loopName'], ['select', 'loopName'], ['function', 'name'], ['[[', 'test'], ['repeat', 'count'], ['coproc', 'coproc']]);
const PLACE_AFTER_WORD: ReadonlyMap<Place, Place> = new Map([['name', 'parens'], ['subject', 'in'], ['loopName', 'loopIn'], ['count', 'command']]);
const PLACE_AFTER_EMPTY_PARENS: ReadonlyMap<Place, Place> = new Map([['argument', 'command'], ['parens', 'command'], ['in', 'command'], ['command', 'closing'], ['coproc', 'closing'], ['coprocName', 'closing']]);
const BEFORE_SUBSHELL: ReadonlySet<Place> = new Set(['command', 'parens', 'coproc', 'coprocName']);

export class ShellCommands {
  private readonly frames: Frame[] = [{ place: 'command', openCases: 0 }];
  private isInWord = false;
  private patternFrom = 0;
  private nextCode = 0;

  constructor(private readonly text: string) {}

  private get frame(): Frame {
    return this.frames[this.frames.length - 1];
  }

  get isInParens(): boolean {
    return this.frames.length > 1;
  }

  get isInList(): boolean {
    return this.frame.place === 'list';
  }

  expectsPatternAt(at: number): boolean {
    return this.frame.place === 'pattern' && at >= this.patternFrom;
  }

  patternEnds(): void {
    this.frame.place = 'command';
    this.isInWord = false;
  }

  blank(): void {
    this.isInWord = false;
  }

  arithmetic(): void {
    const { frame } = this;
    frame.place = frame.place === 'loopName' ? 'command' : frame.place === 'command' ? 'closing' : frame.place;
    this.isInWord = false;
  }

  wordAt(at: number): ShellWord | undefined {
    if (this.isInWord) {
      return undefined;
    }
    this.isInWord = true;
    this.frame.isTestUnfinished = false;
    const end = endAt(WORD_RE, this.text, at);
    this.patternFrom = end ?? at;
    return this.take(end !== undefined && matchesAt(WORD_END_RE, this.text, end) ? this.text.slice(at, end) : '');
  }

  private take(word: string): ShellWord | undefined {
    const { frame } = this;
    switch (frame.place) {
      case 'parens':
        frame.place = 'command';
        return this.takeKeyword(word);
      case 'coprocName':
        frame.place = COMPOUND.has(word) ? 'command' : 'argument';
        return this.take(word);
      case 'command':
      case 'closing':
      case 'coproc':
      case 'pattern':
        return this.takeKeyword(word);
      case 'loopIn':
        if (word === 'do' || word === '{') {
          return this.takeKeyword(word);
        }
        frame.place = word === 'in' ? 'argument' : 'loopIn';
        return undefined;
      case 'in':
        frame.openCases += word === 'in' ? 1 : 0;
        frame.place = word === 'in' ? 'pattern' : 'argument';
        return undefined;
      case 'test':
        frame.place = word === ']]' ? 'closing' : 'test';
        frame.isTestUnfinished = word === '!';
        return undefined;
      default:
        frame.place = PLACE_AFTER_WORD.get(frame.place) ?? frame.place;
        return undefined;
    }
  }

  private takeKeyword(word: string): ShellWord {
    const { frame } = this;
    const isAfterClosing = frame.place === 'closing';
    if (CLOSING_WORDS.has(word)) {
      frame.openCases -= word === 'esac' && frame.openCases > 0 ? 1 : 0;
      frame.place = 'closing';
      return { word, isKeyword: true, isAfterClosing };
    }
    const isKeyword = isAfterClosing ? AFTER_CLOSING.has(word) : BEFORE_COMMAND.has(word) || PLACE_AFTER.has(word);
    frame.place = isKeyword ? (PLACE_AFTER.get(word) ?? 'command') : frame.place === 'coproc' ? 'coprocName' : 'argument';
    frame.isTestUnfinished = frame.place === 'test';
    return { word, isKeyword, isAfterClosing };
  }

  operatorEnd(at: number): number {
    const { text, frame } = this;
    this.isInWord = false;
    if (text[at] === '\n') {
      this.nextLine(at + 1);
      return at + 1;
    }
    const clauseEnd = frame.openCases > 0 ? endAt(CLAUSE_END_RE, text, at) : undefined;
    const isRedirection = '<>'.includes(text[at - 1] ?? ' ') || (text[at] === '&' && text[at + 1] === '>');
    if (frame.place !== 'list' && !(text[at] !== ';' && (isRedirection || frame.place === 'test'))) {
      frame.place = clauseEnd === undefined ? 'command' : 'pattern';
    }
    frame.isTestUnfinished = frame.place === 'test';
    this.patternFrom = clauseEnd ?? at + 1;
    return this.patternFrom;
  }

  private nextLine(at: number): void {
    if (this.frame.place === 'list' && matchesAt(FUNCTION_LINE_RE, this.text, at)) {
      while (this.frame.place === 'list') {
        this.frames.pop();
      }
      this.frame.place = 'command';
    }
    this.frame.place = this.goesOnAt(at) ? this.frame.place : 'command';
  }

  private codeAfter(at: number): number {
    this.nextCode = at < this.nextCode ? this.nextCode : endAt(COMMENT_LINES_RE, this.text, at)!;
    return this.nextCode;
  }

  private goesOnAt(at: number): boolean {
    const { text, frame } = this;
    switch (frame.place) {
      case 'list':
      case 'pattern':
      case 'parens':
        return true;
      case 'loopIn':
        return matchesAt(LOOP_GOES_ON_RE, text, this.codeAfter(at));
      case 'in':
        return matchesAt(CASE_GOES_ON_RE, text, this.codeAfter(at));
      case 'test':
        return !!frame.isTestUnfinished || matchesAt(TEST_GOES_ON_RE, text, this.codeAfter(at));
      default:
        return false;
    }
  }

  open(at: number): void {
    const { text, frame } = this;
    const before = text[at - 1] ?? ' ';
    if ('$<>='.includes(before) && PROCESS_SUBSTITUTION_RE.test(text.slice(Math.max(0, at - 2), at))) {
      this.wordAt(at);
      this.frames.push({ place: 'command', openCases: 0 });
    } else if (before === '=' || (this.isInWord && '@+*?!'.includes(before) && frame.place !== 'command')) {
      this.frames.push({ place: 'list', openCases: 0 });
    } else if (frame.place === 'loopName' || frame.place === 'loopIn') {
      this.frames.push({ place: 'list', placeAfter: 'command', openCases: 0 });
    } else if (matchesAt(EMPTY_PARENS_RE, text, at)) {
      this.frames.push({ place: 'list', placeAfter: PLACE_AFTER_EMPTY_PARENS.get(frame.place), openCases: 0 });
    } else {
      this.frames.push(BEFORE_SUBSHELL.has(frame.place) ? { place: 'command', placeAfter: 'closing', openCases: 0 } : { place: 'list', openCases: 0 });
    }
    this.isInWord = false;
  }

  close(): void {
    if (this.frames.length > 1) {
      const { placeAfter } = this.frames.pop()!;
      this.frame.place = placeAfter ?? this.frame.place;
      this.frame.isTestUnfinished = false;
      this.isInWord = placeAfter === undefined;
    }
  }
}

export function isEsac(text: string, at: number): boolean {
  return matchesAt(ESAC_RE, text, at);
}

export function casePattern(text: string, at: number, skip: (at: number) => number | undefined): { from: number; close: number } | undefined {
  if (isEsac(text, at)) {
    return undefined;
  }
  const from = text[at] === '(' ? at + 1 : at;
  let openParens = 0;
  const limit = Math.min(text.length, from + MAX_PATTERN);
  for (let i = from; i < limit && text[i] !== ';' && text[i] !== '\n'; ) {
    if (text[i] === '#' && /\s/.test(text[i - 1] ?? '')) {
      return undefined;
    }
    if (text[i] === ')' && openParens-- === 0) {
      return { from, close: i };
    }
    openParens += text[i] === '(' ? 1 : 0;
    i = skip(i) ?? i + 1;
  }
  return undefined;
}
