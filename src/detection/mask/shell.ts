import { matchesAt } from '../bodyBrace';
import { lineEndOffset } from '../lines';
import { allLetters } from '../names';
import { casePattern, isEsac, LINE_CONTINUES_RE, ShellCommands } from '../shellCommands';
import { blank, escapeStep } from './common';
import { Heredoc, heredocCloser, heredocsEnd } from './heredoc';
import { ShellExpansions } from './shellExpansion';

const HEREDOC_RE = allLetters(/^<<(-?)[ \t]*((?:'[^'\r\n]*'|"(?:\\[^\r\n]|[^"\\\r\n])*"|\\[^\r\n]|[\w!%+.:/^~@-])+)/);
const WORD_QUOTES_RE = /'([^']*)'|"((?:\\.|[^"\\])*)"|\\(.)/g;
const ESCAPED_IN_QUOTES_RE = /\\(["\\$`])/g;
const GLOB_FLAG_RE = /\(#[A-Za-z][^\s()]*\)/y;
const PLAIN_WORD_RE = allLetters(/^[A-Za-z_]/);

const BEFORE_COMMENT = ' \t\n;|&()<>';
const QUOTES = '\'"`';
const MAX_NEST = 8;
const MAX_UNCLOSED_COMMANDS = 8;

function shellHeredocs(text: string): (at: number) => { heredoc: Heredoc; length: number } | undefined {
  const closesLater = heredocCloser(text);
  return (at) => {
    const open = HEREDOC_RE.exec(text.slice(at, at + 200));
    if (!open) {
      return undefined;
    }
    const word = open[2].replace(WORD_QUOTES_RE, (_all, single?: string, double?: string, escaped?: string) => single ?? double?.replace(ESCAPED_IN_QUOTES_RE, '$1') ?? escaped ?? '');
    const heredoc: Heredoc = { word, closingIndent: open[1] ? 'tabs' : 'none' };
    return /['"]/.test(open[2]) || PLAIN_WORD_RE.test(word) || closesLater(heredoc, at) ? { heredoc, length: open[0].length } : undefined;
  };
}

class ShellMasker {
  private readonly out: string[];
  private readonly heredocAt: ReturnType<typeof shellHeredocs>;
  private readonly expansions: ShellExpansions;
  private unclosedCommands = 0;

  constructor(private readonly text: string) {
    this.out = text.split('');
    this.heredocAt = shellHeredocs(text);
    this.expansions = new ShellExpansions(text);
  }

  masked(): string {
    this.commandsEnd(0, 0);
    return this.out.join('');
  }

  private hide(from: number, to: number, nest: number): void {
    if (nest === 0) {
      blank(this.out, this.text, from, Math.min(to, this.text.length));
    }
  }

  private substitutionEnd(at: number, nest: number): number | undefined {
    const { text } = this;
    const expanded = this.expansions.expansionEnd(at, true);
    const isCommand = text[at + 1] === '(' && text[at + 2] !== '(' && nest < MAX_NEST && this.unclosedCommands < MAX_UNCLOSED_COMMANDS;
    return expanded ?? (isCommand ? this.commandsEnd(at + 2, nest + 1) : undefined);
  }

  private quotedEnd(start: number, nest: number): number {
    const { text } = this;
    const quote = text[start];
    const hasEscapes = quote !== '\'' || text[start - 1] === '$';
    let j = start + 1;
    while (j < text.length && text[j] !== quote) {
      if (hasEscapes && text[j] === '\\') {
        j += 2;
        continue;
      }
      j = (quote === '"' && text[j] === '$' ? this.substitutionEnd(j, nest) : undefined) ?? j + 1;
    }
    return Math.min(j + 1, text.length);
  }

  private skippedInPattern(at: number, nest: number): number | undefined {
    if (QUOTES.includes(this.text[at])) {
      return this.quotedEnd(at, nest);
    }
    if (this.text[at] === '\\') {
      return at + escapeStep(this.text, at);
    }
    return this.text[at] === '$' ? this.substitutionEnd(at, nest) : this.expansions.expansionEnd(at);
  }

  private patternEnd(at: number, nest: number): number | undefined {
    const pattern = casePattern(this.text, at, (i) => this.skippedInPattern(i, nest));
    if (pattern) {
      this.hide(pattern.from, pattern.close, nest);
    }
    return pattern && pattern.close + 1;
  }

  private isLiteralBrace(at: number, bracesInParens: readonly number[]): boolean {
    const { text } = this;
    const isAlone = '{}'.includes(text[at]) && text[at + 1] === ')' && (at === 0 || /[\s|(]/.test(text[at - 1]));
    return isAlone && (text[at] === '{' || bracesInParens[bracesInParens.length - 1] === 0);
  }

  private startsPattern(at: number): boolean {
    const { text } = this;
    return !' \t\r\n#'.includes(text[at]) && !LINE_CONTINUES_RE.test(text.slice(at, at + 3));
  }

  private wordPartEnd(at: number, nest: number, commands: ShellCommands): number | undefined {
    const { text, expansions } = this;
    const ch = text[at];
    const expanded = '$(['.includes(ch) ? (expansions.subscriptEnd(at) ?? expansions.expansionEnd(at)) : undefined;
    if (ch === '(' && expanded !== undefined) {
      commands.arithmetic();
    } else if (expanded !== undefined || QUOTES.includes(ch) || (ch === '\\' && !LINE_CONTINUES_RE.test(text.slice(at, at + 3)))) {
      commands.wordAt(at);
    }
    if (ch === '\\') {
      this.hide(at + 1, at + 2, nest);
      return at + escapeStep(text, at);
    }
    if (expanded !== undefined) {
      this.hide(ch === '$' ? at + 2 : at + 1, expanded - 1, nest);
      return expanded;
    }
    if (!QUOTES.includes(ch)) {
      return undefined;
    }
    const end = this.quotedEnd(at, nest);
    this.hide(at + 1, text[end - 1] === ch && end - 1 > at ? end - 1 : end, nest);
    return end;
  }

  private commentEnd(at: number, nest: number, commands: ShellCommands): number | undefined {
    const { text } = this;
    const isGlobFlag = text[at] === '#' && commands.isInList && text[at - 2] !== '=' && matchesAt(GLOB_FLAG_RE, text, at - 1);
    if (text[at] !== '#' || isGlobFlag || (at > 0 && !BEFORE_COMMENT.includes(text[at - 1]))) {
      return undefined;
    }
    const end = lineEndOffset(text, at);
    this.hide(at, end, nest);
    return end;
  }

  private commandsEnd(start: number, nest: number): number | undefined {
    const { text } = this;
    const commands = new ShellCommands(text);
    const bracesInParens = [0];
    let heredocs: Heredoc[] = [];
    let i = start;
    while (i < text.length) {
      const ch = text[i];
      if (commands.expectsPatternAt(i) && this.startsPattern(i)) {
        const end = this.patternEnd(i, nest);
        if (end !== undefined || !isEsac(text, i)) {
          commands.patternEnds();
        }
        if (end !== undefined) {
          i = end;
          continue;
        }
      }
      const skipped = this.wordPartEnd(i, nest, commands) ?? this.commentEnd(i, nest, commands);
      if (skipped !== undefined) {
        i = skipped;
      } else if (ch === '\n' && heredocs.length) {
        const end = Math.max(i + 1, heredocsEnd(text, i, heredocs));
        this.hide(i, end, nest);
        commands.operatorEnd(i);
        heredocs = [];
        i = end;
      } else if ('\n;&|'.includes(ch)) {
        i = commands.operatorEnd(i);
      } else if (text.startsWith('<<', i)) {
        const open = text[i + 2] === '<' ? undefined : this.heredocAt(i);
        if (open) {
          heredocs.push(open.heredoc);
          this.hide(i + 2, i + open.length, nest);
        }
        commands.blank();
        i += open?.length ?? (text[i + 2] === '<' ? 3 : 2);
      } else {
        if (ch === ')' && nest > 0 && !commands.isInParens) {
          return i + 1;
        }
        this.trackBrackets(i, nest, commands, bracesInParens);
        i++;
      }
    }
    this.unclosedCommands += nest > 0 ? 1 : 0;
    return undefined;
  }

  private trackBrackets(at: number, nest: number, commands: ShellCommands, bracesInParens: number[]): void {
    const ch = this.text[at];
    if (ch === '(') {
      commands.open(at);
      bracesInParens.push(0);
    } else if (ch === ')') {
      commands.close();
      bracesInParens.length = Math.max(1, bracesInParens.length - 1);
    } else if (' \t\r<>'.includes(ch)) {
      commands.blank();
    } else {
      commands.wordAt(at);
      if (this.isLiteralBrace(at, bracesInParens)) {
        this.hide(at, at + 1, nest);
      } else if (ch === '{' || ch === '}') {
        bracesInParens[bracesInParens.length - 1] += ch === '{' ? 1 : -1;
      }
    }
  }
}

export function maskShell(text: string): string {
  return new ShellMasker(text).masked();
}
