import * as fs from 'fs';
import * as path from 'path';
import { flat } from '../checking.mjs';
import { shownPath } from '../common.mjs';
import { seeded, seedFrom } from '../random/seeded.mjs';

const EDITS_PER_FILE = 4;
const LEAST_SYMBOLS = 2;
const CRLF_SHARE = 0.3;
const TYPED = ['(', '{', '<div', '"', "'", '`', '/', 'if (a', 'case x in', 'foo(', '#{', 'function a(', 'class A', '=> ', '/* ', '<<EOF', '[', '<A', '&&', 'x = a<b', 'return', 'import(', '${', '}', ')', 'int a()', 'ATTR(x)'];
const TAGS = ['<%= name %>', '<%= x.name %>', '{{ name }}', '{{name}}', '{{ x.name }}', '<%- name -%>', '${name}', '__NAME__', '{% if a %}', '<# name #>'];

function deletedLine(lines, random) {
  const at = random.below(lines.length);
  const [gone] = lines.splice(at, 1);
  return { at, moved: -1, what: `刪掉第 ${at + 1} 行「${gone.trim()}」` };
}

function cutLine(lines, random) {
  const at = random.below(lines.length);
  if (lines[at].trim().length < 4) {
    return undefined;
  }
  lines[at] = lines[at].slice(0, random.below(lines[at].length));
  return { at, moved: 0, what: `第 ${at + 1} 行只打到「${lines[at].trim()}」` };
}

function insertedLine(lines, random) {
  const at = random.below(lines.length);
  const typed = random.pick(TYPED);
  lines.splice(at, 0, /^[ \t]*/.exec(lines[at])[0] + typed);
  return { at, moved: 1, what: `在第 ${at + 1} 行插入「${typed}」` };
}

function longerLine(lines, random) {
  const at = random.below(lines.length);
  const typed = random.pick(TYPED);
  lines[at] += ` ${typed}`;
  return { at, moved: 0, what: `第 ${at + 1} 行後面加上「${typed}」` };
}

function taggedName(lines, random, symbols) {
  const { name, nameLine: at } = random.pick(symbols);
  const written = name.split(/[.:]/).pop();
  const column = lines[at].indexOf(written);
  if (column < 0 || !/^\w+$/.test(written)) {
    return undefined;
  }
  const tag = random.pick(TAGS);
  const kept = random.chance(0.5) ? 0 : Math.ceil(written.length / 2);
  lines[at] = lines[at].slice(0, column) + written.slice(0, kept) + tag + lines[at].slice(column + written.length);
  return { at, moved: 0, what: `第 ${at + 1} 行的名稱換成「${written.slice(0, kept)}${tag}」` };
}

const EDITS = [deletedLine, cutLine, insertedLine, longerLine, taggedName];

const BLANK_OR_COMMENT_RE = /^\s*(?:$|\/\/|\/?\*|#|--)/;

const keyOf = ({ name, nameLine, endLine }, moved = 0) => `${name} ${nameLine + moved} ${endLine + moved}`;

function isApart(lines, from, to) {
  return lines.slice(from, to).some((line) => !BLANK_OR_COMMENT_RE.test(line));
}

function expected(symbols, lines, { at, moved }) {
  const changedNames = symbols.filter(({ nameLine }) => nameLine === at).map(({ name }) => name);
  return symbols
    .filter(({ name, startLine, endLine }) => !changedNames.includes(name) && ((endLine < at && isApart(lines, endLine + 1, at)) || (startLine > at && isApart(lines, at + 1, startLine))))
    .map((symbol) => ({ symbol, key: keyOf(symbol, symbol.startLine > at ? moved : 0) }));
}

export function editFile(file, seed, before, after) {
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const languageId = after.languageForPath(file, text);
  if (!languageId || text.includes('\r') || before.languageForPath(file, text) !== languageId) {
    return undefined;
  }
  const symbolsIn = ({ detectSymbols, BUILTIN_RULES }, written) => flat(detectSymbols(written, languageId, BUILTIN_RULES).symbols);
  const known = new Set(symbolsIn(before, text).map((symbol) => keyOf(symbol)));
  const symbols = symbolsIn(after, text).filter((symbol) => known.has(keyOf(symbol)));
  const result = { functions: 0, wrongBefore: 0, wrongAfter: 0, worse: [] };
  if (symbols.length < LEAST_SYMBOLS) {
    return result;
  }
  const random = seeded(seedFrom(seed, path.basename(file), text.length));
  const original = text.split('\n');
  for (let i = 0; i < EDITS_PER_FILE; i++) {
    const lines = [...original];
    const edit = random.pick(EDITS)(lines, random, symbols);
    if (!edit) {
      continue;
    }
    const written = lines.join(random.chance(CRLF_SHARE) ? '\r\n' : '\n');
    const want = expected(symbols, original, edit);
    const [foundBefore, foundAfter] = [before, after].map((engine) => new Set(symbolsIn(engine, written).map((symbol) => keyOf(symbol))));
    result.functions += want.length;
    result.wrongBefore += want.filter(({ key }) => !foundBefore.has(key)).length;
    result.wrongAfter += want.filter(({ key }) => !foundAfter.has(key)).length;
    const worse = want.filter(({ key }) => foundBefore.has(key) && !foundAfter.has(key)).map(({ symbol }) => symbol.name);
    if (worse.length) {
      result.worse.push({ count: worse.length, where: `${shownPath(file)}：${edit.what}`, names: worse.slice(0, 3), text: written, extension: path.extname(file) });
    }
  }
  return result;
}
