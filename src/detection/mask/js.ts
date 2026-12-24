import { lineEndOffset } from '../lines';
import { blank, blankComment, escapeStep, withBlankedLineBreaks } from './common';
import { allLetters, isNameChar, isNameStart } from '../names';

const LAST_WORD_RE = allLetters(/([A-Za-z_$][\w$]*)$/);
const KEYWORD_BEFORE_VALUE_RE = allLetters(/(?<![\w$#]|(?<!\.\.)\.)(?:return|typeof|case|do|else|in|of|void|yield|await|throw|delete|new|instanceof|default)$/);
const GENERIC_ARROW_RE = allLetters(/^<(?:const\s+)?[A-Za-z_$][\w$]*\s*(?:[,=]|extends\b)/);
const CONDITION_RE = allLetters(/(?<![\w$.])(?:if|while|with|for(?:\s+await)?)\s*$/);
const MAX_TYPE_ARGUMENTS = 2000;
const OPENED_BY: Record<string, string> = { '>': '<', ')': '(', '}': '{', ']': '[' };

function endsWithKeyword(text: string, end: number): boolean {
  return KEYWORD_BEFORE_VALUE_RE.test(text.slice(Math.max(0, end - 14), end));
}

function endsValue(text: string, end: number, isAfterCondition: boolean): boolean {
  const last = text[end - 1];
  if (last === ')') {
    return !isAfterCondition;
  }
  return last === ']' || ((last === '$' || isNameChar(last)) && !endsWithKeyword(text, end));
}

function regexCanStart(text: string, index: number, isAfterCondition: boolean): boolean {
  let j = index - 1;
  while (j >= 0 && (text[j] === ' ' || text[j] === '\t')) {
    j--;
  }
  if (j < 0 || text[j] === '\n') {
    return true;
  }
  const prev = text[j];
  if (prev === ')') {
    return isAfterCondition;
  }
  if (('+-'.includes(prev) && text[j - 1] === prev) || (prev === '!' && endsValue(text, j, isAfterCondition))) {
    return false;
  }
  if ('(,=:[!&|?{};+-*%<>~^'.includes(prev)) {
    return true;
  }
  return endsWithKeyword(text, j + 1);
}

export function regexLiteralEnd(text: string, index: number, isAfterCondition = false): number | undefined {
  if (!regexCanStart(text, index, isAfterCondition)) {
    return undefined;
  }
  let j = index + 1;
  let inClass = false;
  while (j < text.length && text[j] !== '\n') {
    const c = text[j];
    if (c === '\\') {
      j += 2;
      continue;
    }
    if (c === '[') {
      inClass = true;
    } else if (c === ']') {
      inClass = false;
    } else if (c === '/' && !inClass) {
      return j + 1;
    }
    j++;
  }
  return undefined;
}

function jsxCanStart(text: string, index: number): boolean {
  const next = text[index + 1] ?? '';
  if (!isNameStart(next) && next !== '$' && next !== '>') {
    return false;
  }
  if (GENERIC_ARROW_RE.test(text.slice(index, index + 80))) {
    return false;
  }
  let j = index - 1;
  while (j >= 0 && /\s/.test(text[j])) {
    j--;
  }
  if (j < 0) {
    return true;
  }
  if ('(,=:[!&|?{};>'.includes(text[j])) {
    return true;
  }
  const word = LAST_WORD_RE.exec(text.slice(Math.max(0, j - 10), j + 1));
  return !!word && ['return', 'yield', 'default', 'case', 'else', 'do', 'await'].includes(word[1]);
}

function lastCodeBefore(masked: readonly string[], at: number): number {
  let last = at - 1;
  while (last >= 0 && /\s/.test(masked[last])) {
    last--;
  }
  return last;
}

function opensCondition(masked: readonly string[], paren: number): boolean {
  const end = lastCodeBefore(masked, paren) + 1;
  const from = Math.max(0, end - 20);
  const keyword = CONDITION_RE.exec(masked.slice(from, end).join(''));
  return !!keyword && masked[lastCodeBefore(masked, from + keyword.index)] !== '.';
}

function maskRegexAsString(out: string[], text: string, start: number, end: number): void {
  blank(out, text, start + 1, end - 1);
  out[start] = '"';
  out[end - 1] = '"';
}

const MAX_NEST = 300;

class JsMasker {
  private readonly out: string[];
  private at = 0;
  private nest = 0;

  constructor(
    private readonly text: string,
    private jsx: boolean,
  ) {
    this.out = text.split('');
  }

  masked(): string {
    this.code(false);
    return this.out.join('');
  }

  private nested(run: () => void): void {
    this.nest++;
    try {
      run();
    } finally {
      this.nest--;
    }
  }

  private comment(): boolean {
    const { text, at } = this;
    if (text[at] !== '/' || (text[at + 1] !== '/' && text[at + 1] !== '*')) {
      return false;
    }
    if (text[at + 1] === '/') {
      this.at = lineEndOffset(text, at);
      blank(this.out, text, at, this.at);
      return true;
    }
    const close = text.indexOf('*/', at + 2);
    this.at = close === -1 ? text.length : close + 2;
    blankComment(this.out, text, at, this.at);
    return true;
  }

  private quoted(): void {
    const { text, at } = this;
    let end = at + 1;
    while (end < text.length && text[end] !== text[at] && text[end] !== '\n') {
      end += escapeStep(text, end);
    }
    blank(this.out, text, at + 1, Math.min(end, text.length));
    this.at = Math.min(end + 1, text.length);
  }

  private regex(isAfterCondition: boolean): boolean {
    const end = regexLiteralEnd(this.text, this.at, isAfterCondition);
    if (end === undefined) {
      return false;
    }
    maskRegexAsString(this.out, this.text, this.at, end);
    this.at = end;
    return true;
  }

  private codeInBraces(): void {
    this.at++;
    this.code(true);
    this.at++;
  }

  private template(): void {
    const { text } = this;
    this.at++;
    while (this.at < text.length) {
      const ch = text[this.at];
      if (ch === '`') {
        this.at++;
        return;
      }
      if (ch === '$' && text[this.at + 1] === '{') {
        this.at++;
        this.codeInBraces();
        continue;
      }
      const end = Math.min(text.length, this.at + (ch === '\\' ? 2 : 1));
      blank(this.out, text, this.at, end);
      this.at = end;
    }
  }

  private code(isInBraces: boolean): void {
    if (!isInBraces || this.nest < MAX_NEST) {
      this.nested(() => this.codeBody(isInBraces));
    }
  }

  private codeBody(isInBraces: boolean): void {
    const { text } = this;
    let depth = 0;
    let isAfterCondition = false;
    const parensOfConditions: boolean[] = [];
    while (this.at < text.length) {
      const ch = text[this.at];
      if (this.comment()) {
        continue;
      }
      if (ch === '\'' || ch === '"') {
        this.quoted();
      } else if (ch === '`') {
        this.template();
      } else if (ch === '/' && this.regex(isAfterCondition)) {
        continue;
      } else if (this.jsx && ch === '<' && jsxCanStart(text, this.at)) {
        this.element();
      } else {
        if (ch === '}' && depth === 0 && isInBraces) {
          return;
        }
        if (ch === '{' || ch === '}') {
          depth += ch === '{' ? 1 : -1;
        } else if (ch === '(') {
          parensOfConditions.push(opensCondition(this.out, this.at));
        } else if (ch === ')') {
          isAfterCondition = parensOfConditions.pop() ?? false;
        }
        this.at++;
      }
    }
  }

  private element(): void {
    if (this.nest >= MAX_NEST) {
      this.at++;
      return;
    }
    this.nested(() => {
      if (this.openingTag()) {
        this.children();
      }
    });
  }

  private typeArguments(): void {
    const { text, jsx } = this;
    while (' \t'.includes(text[this.at] || '\n') || this.comment()) {
      this.at += ' \t'.includes(text[this.at] || '\n') ? 1 : 0;
    }
    if (text[this.at] !== '<') {
      return;
    }
    const upcoming = new JsMasker(text.slice(this.at, this.at + MAX_TYPE_ARGUMENTS), false);
    if (withBlankedLineBreaks(() => upcoming.passesAngles()).result) {
      this.jsx = false;
      this.passesAngles();
      this.jsx = jsx;
    }
  }

  private passesAngles(): boolean {
    const { text } = this;
    const opened: string[] = [];
    while (this.at < text.length) {
      const ch = text[this.at];
      if (this.comment()) {
        continue;
      }
      if (ch === '"' || ch === '\'') {
        this.quoted();
      } else if (ch === '`') {
        this.template();
      } else {
        this.at++;
        if ('<({['.includes(ch)) {
          opened.push(ch);
        } else if (')}]'.includes(ch) || (ch === '>' && text[this.at - 2] !== '=')) {
          if (opened.pop() !== OPENED_BY[ch]) {
            return false;
          }
          if (!opened.length) {
            return true;
          }
        }
      }
    }
    return false;
  }

  private openingTag(): boolean {
    const { text } = this;
    this.at++;
    while (this.at < text.length && (isNameChar(text[this.at]) || '$.:-'.includes(text[this.at]))) {
      this.at++;
    }
    this.typeArguments();
    while (this.at < text.length) {
      const ch = text[this.at];
      if (this.comment()) {
        continue;
      }
      if (ch === '>' || (ch === '/' && text[this.at + 1] === '>')) {
        this.at += ch === '>' ? 1 : 2;
        return ch === '>';
      }
      if (ch === '{') {
        this.codeInBraces();
      } else if (ch === '"' || ch === '\'') {
        const close = text.indexOf(ch, this.at + 1);
        const end = close === -1 ? text.length : close;
        blank(this.out, text, this.at + 1, end);
        this.at = end + 1;
      } else {
        this.at++;
      }
    }
    return false;
  }

  private children(): void {
    const { text } = this;
    while (this.at < text.length) {
      const ch = text[this.at];
      if (ch === '<' && text[this.at + 1] === '/') {
        const close = text.indexOf('>', this.at);
        this.at = close === -1 ? text.length : close + 1;
        return;
      }
      if (ch === '<') {
        this.element();
      } else if (ch === '{') {
        this.codeInBraces();
      } else {
        blank(this.out, text, this.at, this.at + 1);
        this.at++;
      }
    }
  }
}

export function maskJs(text: string, jsx: boolean): string {
  return new JsMasker(text, jsx).masked();
}
