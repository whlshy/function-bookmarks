import { blank } from './common';
import { allLetters } from '../names';

const TRANSPOSE_PREV = allLetters(/[A-Za-z0-9_)\]}'.]/);

function isBlockCommentMarker(line: string, marker: string): boolean {
  return line.trim() === marker;
}

export function maskMatlab(text: string): string {
  const out = text.split('');
  const n = text.length;
  let i = 0;
  let lineStart = true;

  while (i < n) {
    const ch = text[i];
    if (ch === '\n') {
      lineStart = true;
      i++;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
      continue;
    }
    if (ch === '%') {
      const le = text.indexOf('\n', i);
      const stop = le === -1 ? n : le;
      if (lineStart && text[i + 1] === '{') {
        const lineEndText = text.slice(i, stop);
        if (isBlockCommentMarker(lineEndText, '%{')) {
          let depth = 1;
          let pos = stop + 1;
          let endPos = n;
          while (pos < n && depth > 0) {
            const nextLe = text.indexOf('\n', pos);
            const nextStop = nextLe === -1 ? n : nextLe;
            const curLine = text.slice(pos, nextStop);
            if (isBlockCommentMarker(curLine, '%{')) {
              depth++;
            } else if (isBlockCommentMarker(curLine, '%}')) {
              depth--;
              if (depth === 0) {
                endPos = nextStop;
                break;
              }
            }
            pos = nextStop + 1;
          }
          blank(out, text, i, endPos);
          i = endPos;
          lineStart = false;
          continue;
        }
      }
      if (lineStart && text[i + 1] === '%' && (text[i + 2] === ' ' || text[i + 2] === '\t')) {
        const title = text.slice(i + 2, stop);
        if (title.trim() !== '') {
          blank(out, text, i + 2, stop);
          i = stop;
          lineStart = false;
          continue;
        }
      }
      blank(out, text, i, stop);
      i = stop;
      lineStart = false;
      continue;
    }
    if (ch === '.' && text[i + 1] === '.' && text[i + 2] === '.') {
      const le = text.indexOf('\n', i);
      const stop = le === -1 ? n : le;
      blank(out, text, i + 3, stop);
      i = stop;
      lineStart = false;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '\n') {
        if (text[j] === '"') {
          if (text[j + 1] === '"') {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      blank(out, text, i + 1, Math.min(j, n));
      i = j < n && text[j] === '"' ? j + 1 : Math.min(j, n);
      lineStart = false;
      continue;
    }
    if (ch === "'") {
      const prev = i > 0 ? text[i - 1] : '';
      if (prev && TRANSPOSE_PREV.test(prev)) {
        i++;
        lineStart = false;
        continue;
      }
      let j = i + 1;
      while (j < n && text[j] !== '\n') {
        if (text[j] === "'") {
          if (text[j + 1] === "'") {
            j += 2;
            continue;
          }
          break;
        }
        j++;
      }
      blank(out, text, i + 1, Math.min(j, n));
      i = j < n && text[j] === "'" ? j + 1 : Math.min(j, n);
      lineStart = false;
      continue;
    }
    lineStart = false;
    i++;
  }
  return out.join('');
}
