import { lineEndOffset } from '../lines';
import { execAt } from '../matches';
import { allLetters, isNameChar } from '../names';
import { RUBY_OPERATOR } from '../rubyNames';
import { blank, blankComment } from './common';
import { Heredoc, heredocsEnd } from './heredoc';
import { rubyHeredocs } from './rubyHeredoc';
import { canStartText, isMethodName, meaningAt, RubyLocals } from './rubyValues';

const COMMENT_BLOCK_START_RE = /=begin(?=\s|$)/y;
const COMMENT_BLOCK_END_RE = /^=end(?=\s|$).*$/gm;
const END_OF_CODE_RE = /__END__\r?(?:\n|$)/y;
const PERCENT_RE = /%([qQwWiIrsx]?)((?![)\]}>])[!-/:-@[-^`{-~])/y;
const CHARACTER_RE = /\?(?:\\(?:[CM]-\\?|c)*[^\n]|[^\s\\])/y;
const TEMPLATE_TAG_RE = /<%(?:[=#-]|(?=[ \t]))(?:(?!%>)[\s\S]){0,400}%>/y;
const OPERATOR_SYMBOL_RE = new RegExp(`:(?:${RUBY_OPERATOR})`, 'y');
const SPECIAL_VARIABLE_RE = allLetters(/^\$(?:["'`/~;,.<>!@&+=:?*$\\]|_(?!\w))/);
const PAIRED: Record<string, string> = { '(': ')', '[': ']', '{': '}', '<': '>' };
const WITHOUT_INTERPOLATION = 'qwis';
const REGEX_END_RE = /\/[a-z]*(?=[\s,;.)\]}#=!&|?:]|$)/y;
const MAX_UNPARENTHESIZED_REGEX = 2000;
const MAX_REGEX = 20_000;
const MAX_NEST = 100;
const MAX_WASTED_SCAN = 2_000_000;

interface Literal {
  from: number;
  close: string;
  open?: string;
  interpolates: boolean;
  closed?: Closed;
}

interface Closed {
  at: number;
  heredocs: Heredoc[];
}

class RubyMask {
  readonly out: string[];
  private readonly locals: RubyLocals;
  private readonly heredocAt: ReturnType<typeof rubyHeredocs>;
  private heredocs: Heredoc[] = [];
  private nest = 0;
  private wastedScan = 0;
  private lookingAhead = 0;

  constructor(private readonly text: string) {
    this.out = text.split('');
    this.locals = new RubyLocals(text);
    this.heredocAt = rubyHeredocs(text, this.locals);
  }

  code(): void {
    for (let i = 0; i < this.text.length; ) {
      i = this.lineBreakEnd(i) ?? this.lineStartEnd(i) ?? this.commentEnd(i) ?? this.heredocStartEnd(i) ?? this.tokenEnd(i) ?? this.literalEnd(i) ?? i + 1;
    }
  }

  private hide(from: number, to: number, how = blank): void {
    if (!this.lookingAhead) {
      how(this.out, this.text, from, Math.min(to, this.text.length));
    }
  }

  private interpolationEnd(start: number): number {
    let depth = 0;
    for (let i = start; i < this.text.length; ) {
      const ch = this.text[i];
      if (ch === '}' && depth === 0) {
        return i;
      }
      depth += ch === '{' ? 1 : ch === '}' ? -1 : 0;
      i = this.lineBreakEnd(i) ?? this.commentEnd(i) ?? this.heredocStartEnd(i) ?? this.tokenEnd(i) ?? this.literalEnd(i) ?? i + 1;
    }
    return this.text.length;
  }

  private lineBreakEnd(i: number): number | undefined {
    if (this.text[i] !== '\n' || !this.heredocs.length) {
      return undefined;
    }
    const end = heredocsEnd(this.text, i, this.heredocs);
    this.hide(i, end);
    this.heredocs = [];
    return Math.max(i + 1, end);
  }

  private lineStartEnd(i: number): number | undefined {
    if (i > 0 && this.text[i - 1] !== '\n') {
      return undefined;
    }
    const isBlock = execAt(COMMENT_BLOCK_START_RE, this.text, i);
    if (isBlock || execAt(END_OF_CODE_RE, this.text, i)) {
      const close = isBlock && execAt(COMMENT_BLOCK_END_RE, this.text, i);
      const end = close ? close.index + close[0].length : this.text.length;
      this.hide(i, end, blankComment);
      return end;
    }
    this.locals.enterScopeAt(i);
    return undefined;
  }

  private commentEnd(i: number): number | undefined {
    if (this.text[i] !== '#') {
      return undefined;
    }
    const end = lineEndOffset(this.text, i);
    this.hide(i, end);
    return end;
  }

  private heredocStartEnd(i: number): number | undefined {
    if (this.text[i] !== '<' || this.text[i + 1] !== '<') {
      return undefined;
    }
    const open = this.heredocAt(i);
    if (!open) {
      return i + 2;
    }
    this.heredocs.push(open.heredoc);
    this.asValue(i + 2, i + open.length);
    return i + open.length;
  }

  private tokenEnd(i: number): number | undefined {
    const { text } = this;
    if (text[i] === '<') {
      const tag = execAt(TEMPLATE_TAG_RE, text, i)?.[0];
      return tag === undefined ? undefined : tag.startsWith('<%=') ? this.asValue(i, i + tag.length) : this.asNothing(i, i + tag.length);
    }
    if (text[i] === '$') {
      return SPECIAL_VARIABLE_RE.test(text.slice(i, i + 3)) ? this.asValue(i + 1, i + 2) : undefined;
    }
    if (text[i] === ':') {
      const isLabel = isNameChar(text[i - 1]) || '"\'?!:'.includes(text[i - 1] ?? ' ');
      const symbol = isLabel ? null : execAt(OPERATOR_SYMBOL_RE, text, i);
      return symbol ? this.asValue(i + 1, i + symbol[0].length) : undefined;
    }
    const end = text[i] === '?' && execAt(CHARACTER_RE, text, i) ? CHARACTER_RE.lastIndex : undefined;
    if (end === undefined || isNameChar(text[end]) || !canStartText(meaningAt(text, i, this.locals))) {
      return undefined;
    }
    return this.asValue(i, end);
  }

  private literalEnd(i: number): number | undefined {
    const { text } = this;
    const literal = this.literalAt(i);
    if (!literal) {
      return undefined;
    }
    const closed = literal.closed ?? this.closeOf(literal, text.length);
    if (!closed && (text[i] === '/' || text[i] === '%')) {
      return undefined;
    }
    this.heredocs = closed?.heredocs ?? this.heredocs;
    return this.asValue(i, (closed?.at ?? text.length) + 1);
  }

  private asNothing(from: number, to: number): number {
    this.hide(from, to);
    return to;
  }

  private asValue(from: number, to: number): number {
    this.hide(from, to);
    if (!this.lookingAhead) {
      this.out[from] = '"';
      if (to <= this.text.length) {
        this.out[to - 1] = '"';
      }
    }
    return to;
  }

  private literalAt(i: number): Literal | undefined {
    const { text } = this;
    const ch = text[i];
    if (ch === '"' || ch === '\'' || ch === '`') {
      return ch === '`' && isMethodName(text, i) ? undefined : { from: i + 1, close: ch, interpolates: ch !== '\'' };
    }
    const literal = ch === '/' ? { from: i + 1, close: '/', interpolates: true } : ch === '%' ? this.percentLiteral(i) : undefined;
    const meaning = literal ? meaningAt(text, i, this.locals) : 'operator';
    if (!literal || !canStartText(meaning)) {
      return undefined;
    }
    if (meaning !== 'text' && /[\s=]/.test(text[i + 1])) {
      return undefined;
    }
    const closed = ch === '%' ? undefined : this.regexEnd(literal, i, meaning === 'text' ? MAX_REGEX : MAX_UNPARENTHESIZED_REGEX);
    return ch === '%' || closed ? { ...literal, closed } : undefined;
  }

  private regexEnd(literal: Literal, at: number, maxLength: number): Closed | undefined {
    const { text } = this;
    const lineEnd = lineEndOffset(text, at);
    const closed = this.closeOf(literal, Math.min(text.length, Math.max(lineEnd, at + maxLength)));
    return closed && (closed.at < lineEnd || execAt(REGEX_END_RE, text, closed.at)) ? closed : undefined;
  }

  private percentLiteral(i: number): Literal | undefined {
    const m = execAt(PERCENT_RE, this.text, i);
    return m ? { from: i + m[0].length, open: m[2], close: PAIRED[m[2]] ?? m[2], interpolates: !m[1] || !WITHOUT_INTERPOLATION.includes(m[1]) } : undefined;
  }

  private closeOf(literal: Literal, limit: number): Closed | undefined {
    const pending = this.heredocs;
    this.heredocs = [...pending];
    this.lookingAhead++;
    const at = this.locals.lookingAhead(() => this.findClose(literal, limit));
    const closed = at === undefined ? undefined : { at, heredocs: this.heredocs };
    this.lookingAhead--;
    this.heredocs = pending;
    return closed;
  }

  private findClose({ from, close, open, interpolates }: Literal, limit: number): number | undefined {
    const { text } = this;
    let depth = 0;
    for (let j = from; j < limit && this.wastedScan < MAX_WASTED_SCAN; j++) {
      const ch = text[j];
      if (ch === '\\') {
        j++;
      } else if (interpolates && ch === '#' && text[j + 1] === '{' && this.nest < MAX_NEST) {
        this.nest++;
        j = this.interpolationEnd(j + 2);
        this.nest--;
      } else if (ch === '\n' && this.heredocs.length) {
        j = this.lineBreakEnd(j)! - 1;
      } else if (ch === close) {
        if (depth === 0) {
          return j;
        }
        depth--;
      } else if (ch === open) {
        depth++;
      }
    }
    this.wastedScan += limit - from;
    return undefined;
  }
}

export function maskRuby(text: string): string {
  const mask = new RubyMask(text);
  mask.code();
  return mask.out.join('');
}
