import { allLetters, isNameChar } from '../names';
import { Heredoc, heredocCloser } from './heredoc';

const HEREDOC_RE = allLetters(/^<<([~-]?)(?:(['"`])((?:(?!\2)[^\r\n])+)\2|([A-Za-z_]\w*))/);
const NAME_RE = allLetters(/(?<![\w@$.])[a-z_]\w*/g);
const ASSIGNED_RE = allLetters(/(?<![\w@$.])([a-z_]\w*)[ \t]*(?:[-+*/%&|^]|\*\*|\|\||&&|<<|>>)?=(?![=~>])/g);
const DECLARING_RE = allLetters(/\|[^|\r\n]{0,200}\||\bdef\b[^\r\n;=]{0,500}|\bfor\b[^\r\n]{0,200}?\bin\b|=>[ \t]*[a-z_]\w*|^[^=\r\n#"'(]{0,200},[^=\r\n#"'(]{0,200}=(?![=~>])/gm);

const AFTER_VALUE = ')]}"\'`';
const VALUE_WORDS = new Set(['end', 'self', 'nil', 'true', 'false', 'class', '__FILE__', '__LINE__', '__ENCODING__']);
const WORDS_BEFORE_VALUE = new Set([
  'and', 'or', 'not', 'if', 'elsif', 'else', 'unless', 'while', 'until', 'when', 'case', 'in', 'then', 'do', 'return', 'begin', 'rescue', 'ensure', 'break', 'next',
]);

function localNames(text: string): Set<string> {
  const names = new Set<string>();
  for (const m of text.matchAll(ASSIGNED_RE)) {
    names.add(m[1]);
  }
  for (const [declaring] of text.matchAll(DECLARING_RE)) {
    for (const [name] of declaring.matchAll(NAME_RE)) {
      names.add(name);
    }
  }
  return names;
}

type Meaning = 'text' | 'operator' | 'text if closed';

function meaningAt(text: string, at: number, isLocal: (name: string) => boolean): Meaning {
  let end = at;
  while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t')) {
    end--;
  }
  const spaced = end < at;
  if (end > 0 && AFTER_VALUE.includes(text[end - 1])) {
    return 'operator';
  }
  const wordEnd = '?!'.includes(text[end - 1] ?? ' ') ? end - 1 : end;
  let start = wordEnd;
  while (start > 0 && isNameChar(text[start - 1])) {
    start--;
  }
  const word = text.slice(start, wordEnd);
  if (!word) {
    return 'text';
  }
  const calledOnObject = text[start - 1] === '.' || text.slice(Math.max(0, start - 2), start) === '::';
  if (!calledOnObject && WORDS_BEFORE_VALUE.has(word)) {
    return 'text';
  }
  const isValue = /^\d/.test(word) || '@$:'.includes(text[start - 1] ?? ' ') || VALUE_WORDS.has(word) || isLocal(word);
  return !spaced || (!calledOnObject && isValue) ? 'operator' : 'text if closed';
}

export function rubyHeredocs(text: string): (at: number) => { heredoc: Heredoc; length: number } | undefined {
  const closesLater = heredocCloser(text);
  let locals: Set<string> | undefined;
  const isLocal = (name: string) => (locals ??= localNames(text)).has(name);
  return (at) => {
    const open = HEREDOC_RE.exec(text.slice(at, at + 200));
    const meaning = open ? meaningAt(text, at, isLocal) : 'operator';
    if (!open || meaning === 'operator') {
      return undefined;
    }
    const heredoc: Heredoc = { word: open[3] ?? open[4], closingIndent: open[1] ? 'any' : 'none' };
    return (meaning === 'text' && open[1]) || closesLater(heredoc, at) ? { heredoc, length: open[0].length } : undefined;
  };
}
