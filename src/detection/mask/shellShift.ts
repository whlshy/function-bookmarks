const TOKEN_RE = /<<|\$[[{]|\$?\(|[)\]}[]/g;

interface Frame {
  closedBy: ')' | ']' | '}';
  at: number;
  firstShift: number;
  holdsCommands?: boolean;
  onlyGroups?: boolean;
}

export function shiftOperators(text: string): ReadonlySet<number> {
  const found = new Set<number>();
  const frames: Frame[] = [];
  const shifts: number[] = [];
  let openParens = 0;
  const confirm = (frame: Frame) => {
    for (const at of shifts.splice(frame.firstShift)) {
      found.add(at);
    }
  };
  const top = () => frames[frames.length - 1] as Frame | undefined;
  const open = (closedBy: Frame['closedBy'], at: number, more: Partial<Frame> = {}) => {
    frames.push({ closedBy, at, firstShift: shifts.length, ...more });
  };
  const closeParen = (at: number) => {
    if (openParens === 0) {
      return;
    }
    let frame = frames.pop()!;
    while (frame.closedBy !== ')') {
      frame = frames.pop()!;
    }
    openParens--;
    if (top()?.at === frame.at - 1 && top()?.closedBy === ')' && text[at + 1] === ')') {
      confirm(frame);
    } else if (frame.holdsCommands) {
      shifts.splice(frame.firstShift);
    }
  };
  for (const { 0: token, index } of text.matchAll(TOKEN_RE)) {
    if (token === '<<') {
      shifts.push(index);
    } else if (token.endsWith('(')) {
      open(')', index + token.length - 1, { holdsCommands: token === '$(' });
      openParens++;
    } else if (token === ')') {
      closeParen(index);
    } else if (token === '${') {
      open('}', index);
    } else if (token === '$[' || (token === '[' && /\w/.test(text[index - 1] ?? ''))) {
      open(']', index);
    } else if (token === '[') {
      if (top()?.closedBy === ']') {
        open(']', index, { onlyGroups: true });
      }
    } else if (top()?.closedBy === token) {
      const frame = frames.pop()!;
      if (!frame.onlyGroups) {
        confirm(frame);
      }
    }
  }
  return found;
}
