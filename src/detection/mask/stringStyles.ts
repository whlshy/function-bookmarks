import { matchesAt } from '../bodyBrace';
import { isNameChar } from '../names';
import { escapeStep } from './common';
import { countAt, escapeAt, OpenedString, Searches, StringStyle } from './interpolation';
import { swiftRegexAt } from './swiftRegex';

const CSHARP_OPEN_RE = /(\$*)(@?)(\$*)("+)/y;
const SWIFT_OPEN_RE = /(#*)("""|")/y;

function csharpAt(text: string, at: number): OpenedString | undefined {
  CSHARP_OPEN_RE.lastIndex = at;
  const m = '"$@'.includes(text[at]) ? CSHARP_OPEN_RE.exec(text) : null;
  if (!m) {
    return undefined;
  }
  const isRaw = !m[2] && m[4].length >= 3;
  const isVerbatim = m[2] === '@';
  const quotes = isRaw ? m[4].length : 1;
  const braces = m[1].length + m[3].length;
  return {
    from: at + m[0].length - m[4].length + quotes,
    isMultiline: isRaw || isVerbatim,
    tokenAt: (i) => {
      if (text[i] === '"') {
        const count = countAt(text, i, '"');
        const closes = isRaw ? count >= quotes : !isVerbatim || count % 2 === 1;
        return { kind: closes ? 'close' : 'text', end: i + (isRaw || isVerbatim ? count : 1) };
      }
      if (text[i] === '{' && braces > 0) {
        const count = countAt(text, i, '{');
        return { kind: (isRaw ? count >= braces : count % 2 === 1) ? 'code' : 'text', end: i + count };
      }
      return isRaw || isVerbatim ? undefined : escapeAt(text, i);
    },
  };
}

function dollarAt(text: string, at: number, dollars: number): OpenedString | undefined {
  if (text[at] !== '"') {
    return undefined;
  }
  const isRaw = text.startsWith('"""', at);
  return {
    from: at + (isRaw ? 3 : 1),
    isMultiline: isRaw,
    tokenAt: (i) => {
      if (text[i] === '"') {
        const count = countAt(text, i, '"');
        return isRaw ? { kind: count >= 3 ? 'close' : 'text', end: i + count } : { kind: 'close', end: i + 1 };
      }
      if (dollars > 0 && text[i] === '$') {
        const count = countAt(text, i, '$');
        const opensCode = count >= dollars && text[i + count] === '{';
        return { kind: opensCode ? 'code' : 'text', end: i + count + (opensCode ? 1 : 0) };
      }
      return isRaw ? undefined : escapeAt(text, i);
    },
  };
}

function kotlinAt(text: string, at: number): OpenedString | undefined {
  if (text[at] !== '"') {
    return undefined;
  }
  let dollars = 0;
  while (text[at - dollars - 1] === '$') {
    dollars++;
  }
  return dollarAt(text, at, Math.max(1, dollars));
}

function scalaAt(text: string, at: number): OpenedString | undefined {
  const interpolates = isNameChar(text[at - 1]);
  const opened = dollarAt(text, at, interpolates ? 1 : 0);
  const isEscape = (i: number) => interpolates && text[i] === '$' && (text[i + 1] === '$' || text[i + 1] === '"');
  return opened && { ...opened, tokenAt: (i) => (isEscape(i) ? { kind: 'text', end: i + 2 } : opened.tokenAt(i)) };
}

function dartAt(text: string, at: number): OpenedString | undefined {
  const quote = text[at];
  if (quote !== '"' && quote !== '\'') {
    return undefined;
  }
  const isRaw = text[at - 1] === 'r' && !isNameChar(text[at - 2]) && text[at - 2] !== '$';
  const closer = text.startsWith(quote.repeat(3), at) ? quote.repeat(3) : quote;
  return {
    from: at + closer.length,
    isMultiline: closer.length === 3,
    tokenAt: (i) => {
      if (text.startsWith(closer, i)) {
        return { kind: 'close', end: i + closer.length };
      }
      if (isRaw) {
        return undefined;
      }
      return text[i] === '$' && text[i + 1] === '{' ? { kind: 'code', end: i + 2 } : escapeAt(text, i);
    },
  };
}

function javaAt(text: string, at: number): OpenedString | undefined {
  if (text[at] !== '"') {
    return undefined;
  }
  const closer = text.startsWith('"""', at) ? '"""' : '"';
  return {
    from: at + closer.length,
    isMultiline: closer.length === 3,
    tokenAt: (i) => (text.startsWith(closer, i) ? { kind: 'close', end: i + closer.length } : escapeAt(text, i)),
  };
}

function swiftAt(text: string, at: number, searches: Searches): OpenedString | undefined {
  if (text[at] === '#' && text[at - 1] === '#') {
    return undefined;
  }
  SWIFT_OPEN_RE.lastIndex = at;
  const m = '"#'.includes(text[at]) ? SWIFT_OPEN_RE.exec(text) : null;
  if (!m) {
    return swiftRegexAt(text, at, searches);
  }
  const hashes = m[1];
  const oneLineClose = hashes ? text.indexOf(`"${hashes}`, at + hashes.length + 1) : -1;
  const isOneLine = oneLineClose !== -1 && !text.slice(at, oneLineClose).includes('\n');
  const quotes = isOneLine ? '"' : m[2];
  const closer = quotes + hashes;
  const escape = `\\${hashes}`;
  return {
    from: at + hashes.length + quotes.length,
    isMultiline: quotes.length === 3,
    tokenAt: (i) => {
      if (text.startsWith(closer, i)) {
        return { kind: 'close', end: i + closer.length };
      }
      if (!text.startsWith(escape, i)) {
        return undefined;
      }
      const end = i + escape.length + 1;
      return text[end - 1] === '(' ? { kind: 'code', end } : hashes ? { kind: 'text', end } : escapeAt(text, i);
    },
  };
}

const PHP_CODE_LINE_RE = /\n[ \t]*(?:[*#}]|\/[/*]|(?:(?:public|protected|private|static|final|abstract|readonly)[ \t]+)*(?:function|class|interface|trait|enum)[ \t])/;
const AFTER_PHP_COMMAND_RE = /[ \t]*(?:[;),.\]?:]|[=!]=|\r?\n[ \t]*[;).\]])/y;
const MAX_PHP_COMMAND = 2000;

function isPhpCommand(text: string, at: number): boolean {
  let close = at + 1;
  while (close < text.length && text[close] !== '`') {
    close += escapeStep(text, close);
  }
  if (close >= text.length) {
    return false;
  }
  return matchesAt(AFTER_PHP_COMMAND_RE, text, close + 1) || (close - at <= MAX_PHP_COMMAND && !PHP_CODE_LINE_RE.test(text.slice(at, close)));
}

function phpAt(text: string, at: number): OpenedString | undefined {
  const quote = text[at];
  if (quote !== '"' && quote !== '\'' && !(quote === '`' && isPhpCommand(text, at))) {
    return undefined;
  }
  return {
    from: at + 1,
    isMultiline: true,
    tokenAt: (i) => {
      if (text[i] === quote) {
        return { kind: 'close', end: i + 1 };
      }
      const opensCode = quote !== '\'' && ((text[i] === '{' && text[i + 1] === '$') || (text[i] === '$' && text[i + 1] === '{'));
      return opensCode ? { kind: 'code', end: i + (text[i] === '$' ? 2 : 1) } : escapeAt(text, i);
    },
  };
}

function pythonAt(text: string, at: number): OpenedString | undefined {
  const quote = text[at];
  if (quote !== '"' && quote !== '\'') {
    return undefined;
  }
  const closer = text.startsWith(quote.repeat(3), at) ? quote.repeat(3) : quote;
  const prefix = /(?:^|[^\w])([A-Za-z]{1,2})$/.exec(text.slice(Math.max(0, at - 3), at))?.[1].toLowerCase() ?? '';
  const interpolates = prefix.includes('f') || prefix.includes('t');
  return {
    from: at + closer.length,
    isMultiline: closer.length === 3,
    tokenAt: (i) => {
      if (text.startsWith(closer, i)) {
        return { kind: 'close', end: i + closer.length };
      }
      if (interpolates && text[i] === '{') {
        const count = countAt(text, i, '{');
        return { kind: count % 2 === 1 ? 'code' : 'text', end: i + count };
      }
      return escapeAt(text, i);
    },
  };
}

export const CSHARP_STRINGS: StringStyle = { hasFormats: true, hasCharacters: true, comments: 'flat', openedAt: csharpAt };
export const JAVA_STRINGS: StringStyle = { hasFormats: false, hasCharacters: true, openedAt: javaAt };
export const KOTLIN_STRINGS: StringStyle = { hasFormats: false, hasCharacters: true, comments: 'nested', openedAt: kotlinAt };
export const SCALA_STRINGS: StringStyle = { hasFormats: false, hasCharacters: true, comments: 'nested', openedAt: scalaAt };
export const DART_STRINGS: StringStyle = { hasFormats: false, hasCharacters: false, comments: 'nested', openedAt: dartAt };
export const SWIFT_STRINGS: StringStyle = { hasFormats: false, hasCharacters: false, comments: 'nested', openedAt: swiftAt };
export const PHP_STRINGS: StringStyle = { hasFormats: false, hasCharacters: false, comments: 'flat', openedAt: phpAt };
export const PYTHON_STRINGS: StringStyle = { hasFormats: true, hasCharacters: false, comments: 'hash', openedAt: pythonAt };
