import { allLetters } from '../names';
import { Heredoc, heredocCloser } from './heredoc';
import { meaningAt, RubyLocals } from './rubyValues';

const HEREDOC_RE = allLetters(/^<<([~-]?)(?:(['"`])((?:(?!\2)[^\r\n])+)\2|([A-Za-z_]\w*))/);

export function rubyHeredocs(text: string, locals: RubyLocals): (at: number) => { heredoc: Heredoc; length: number } | undefined {
  const closesLater = heredocCloser(text);
  return (at) => {
    const open = HEREDOC_RE.exec(text.slice(at, at + 200));
    const meaning = open ? meaningAt(text, at, locals) : 'operator';
    if (!open || meaning === 'operator' || (meaning === 'operator after variable' && !open[1])) {
      return undefined;
    }
    const heredoc: Heredoc = { word: open[3] ?? open[4], closingIndent: open[1] ? 'any' : 'none' };
    return closesLater(heredoc, at) ? { heredoc, length: open[0].length } : undefined;
  };
}
