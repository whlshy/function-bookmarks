import { execAt, matchesOf } from '../matches';
import { allLetters, isNameChar } from '../names';

const NAME_RE = allLetters(/(?<![\w@$.])[a-z_]\w*/g);
const ASSIGNED_RE = allLetters(/(?<![\w@$.])([a-z_]\w*)[ \t]*(?:[-+*/%&|^]|\*\*|\|\||&&|<<|>>)?=(?![=~>])/g);
const DECLARING_RE = allLetters(/\|[^|\r\n]{0,200}\||\bdef\b[^\r\n;=]{0,500}|\bfor\b[^\r\n]{0,200}?\bin\b|=>[ \t]*[a-z_]\w*|^[^=\r\n#"'(]{0,200},[^=\r\n#"'(]{0,200}=(?![=~>])/gm);
const SCOPE_START_RE = allLetters(/[ \t]*(?:[a-z_]\w*[ \t]+){0,3}(?:def|class|module)(?![\w?!:=.])/y);

const AFTER_VALUE = ')]}"\'`';
const VALUE_WORDS = new Set(['end', 'self', 'nil', 'true', 'false', 'class', '__FILE__', '__LINE__', '__ENCODING__']);
const WORDS_BEFORE_VALUE = new Set([
  'and', 'or', 'not', 'if', 'elsif', 'else', 'unless', 'while', 'until', 'when', 'case', 'in', 'then', 'do', 'return', 'begin', 'rescue', 'ensure', 'break', 'next',
]);
const MAX_LINE_SCAN = 2000;

export type Meaning = 'text' | 'operator' | 'operator after variable' | 'text if closed';

export class RubyLocals {
  private names = new Set<string>();
  private readonly namesAhead: Set<string>[] = [];
  private scanned = 0;

  constructor(private readonly text: string) {}

  enterScopeAt(lineStart: number): void {
    if (execAt(SCOPE_START_RE, this.text, lineStart)) {
      this.names = new Set();
      this.scanned = lineStart;
    }
  }

  lookingAhead<T>(run: () => T): T {
    const { scanned } = this;
    this.namesAhead.push(new Set());
    try {
      return run();
    } finally {
      this.namesAhead.pop();
      this.scanned = scanned;
    }
  }

  has(name: string, before: number): boolean {
    const names = this.namesAhead[this.namesAhead.length - 1] ?? this.names;
    const added = this.text.slice(this.scanned, before);
    for (const m of matchesOf(ASSIGNED_RE, added)) {
      names.add(m[1]);
    }
    for (const [declaring] of matchesOf(DECLARING_RE, added)) {
      for (const [declared] of matchesOf(NAME_RE, declaring)) {
        names.add(declared);
      }
    }
    this.scanned = Math.max(this.scanned, this.text.lastIndexOf('\n', before - 1) + 1, before - MAX_LINE_SCAN);
    return this.names.has(name) || this.namesAhead.some((ahead) => ahead.has(name));
  }
}

function afterSpacesBefore(text: string, at: number): number {
  let end = at;
  while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t')) {
    end--;
  }
  return end;
}

function wordStart(text: string, end: number): number {
  let start = end;
  while (start > 0 && isNameChar(text[start - 1])) {
    start--;
  }
  return start;
}

export function canStartText(meaning: Meaning): boolean {
  return meaning === 'text' || meaning === 'text if closed';
}

export function isMethodName(text: string, at: number): boolean {
  const end = afterSpacesBefore(text, at);
  return (text[end - 1] === '.' && text[end - 2] !== '.') || (text.slice(end - 3, end) === 'def' && wordStart(text, end) === end - 3);
}

export function meaningAt(text: string, at: number, locals: RubyLocals): Meaning {
  const end = afterSpacesBefore(text, at);
  const spaced = end < at;
  if (isMethodName(text, at) || (end > 0 && AFTER_VALUE.includes(text[end - 1]))) {
    return 'operator';
  }
  const wordEnd = '?!'.includes(text[end - 1] ?? ' ') ? end - 1 : end;
  const start = wordStart(text, wordEnd);
  const word = text.slice(start, wordEnd);
  if (!word) {
    return 'text';
  }
  const calledOnObject = text[start - 1] === '.' || text.slice(Math.max(0, start - 2), start) === '::';
  if (!calledOnObject && WORDS_BEFORE_VALUE.has(word)) {
    return 'text';
  }
  if (!spaced || (!calledOnObject && (/^\d/.test(word) || '@$:'.includes(text[start - 1] ?? ' ') || VALUE_WORDS.has(word)))) {
    return 'operator';
  }
  return !calledOnObject && locals.has(word, at) ? 'operator after variable' : 'text if closed';
}
