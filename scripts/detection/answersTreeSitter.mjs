import * as fs from 'fs';
import { createRequire } from 'module';
import * as path from 'path';
import { Language, Parser } from 'web-tree-sitter';
import { filesUnder, MAX_FILE_BYTES } from './common.mjs';
import { downloadedFile, sampleDirs } from './samples.mjs';
import { LANGUAGES } from './treeSitter/index.mjs';

const { resolve } = createRequire(import.meta.url);
const parsers = new Map();

let started;

async function loadedParser(grammar, download) {
  started ??= Parser.init();
  await started;
  const language = await Language.load(download ? await downloadedFile(download) : resolve(`tree-sitter-wasms/out/tree-sitter-${grammar}.wasm`));
  return new Parser().setLanguage(language);
}

function parserFor(grammar, download) {
  if (!parsers.has(grammar)) {
    parsers.set(grammar, loadedParser(grammar, download));
  }
  return parsers.get(grammar);
}

function lastLine({ startPosition, endPosition }) {
  return Math.max(startPosition.row, endPosition.column === 0 ? endPosition.row - 1 : endPosition.row);
}

function isFirstOnLine(lines, node, name) {
  const { row, column } = name.startPosition;
  return node.startPosition.row < row ? true : lines[row].slice(0, Math.min(column, node.startPosition.column)).trim() === '';
}

function isPreprocessed(lines, row) {
  return /^\s*#\s*el/.test(lines[row - 1] ?? '') || /\\\r?$/.test(lines[row]);
}

function hasAnotherHeader(lines, row) {
  return /^\s*#\s*el/.test(lines[row + 1] ?? '');
}

function answersIn(root, lines, { types, describe }) {
  const described = new Map();
  for (const node of root.descendantsOfType(types)) {
    const found = node && !node.hasError && describe(node);
    if (found) {
      described.set(node.id, { node, ...found });
    }
  }
  const ownerOf = (node) => {
    for (let parent = node.parent; parent; parent = parent.parent) {
      const owner = described.get(parent.id);
      if (owner) {
        return owner;
      }
    }
    return undefined;
  };
  return [...described.values()].map(({ node, name, at, start = node, end = node, optional, onlyIn }) => ({
    name,
    line: at.startPosition.row,
    column: at.startPosition.column,
    endLine: hasAnotherHeader(lines, start.startPosition.row) ? undefined : lastLine(end),
    optional: optional || !isFirstOnLine(lines, start, at) || isPreprocessed(lines, start.startPosition.row) || (onlyIn !== undefined && ownerOf(node)?.group !== onlyIn),
  }));
}

function isInside(nodes) {
  const ranges = nodes.map((node) => [node.startPosition.row, node.endPosition.row]);
  return ({ nameLine }) => ranges.some(([first, last]) => nameLine >= first && nameLine <= last);
}

async function answerFor(file, language, languageForPath) {
  return fs.statSync(file).size > MAX_FILE_BYTES ? { file, skipped: '檔案太大' } : answerForText(file, fs.readFileSync(file, 'utf8'), language, languageForPath);
}

async function answerForText(file, written, language, languageForPath) {
  if (written.includes('\uFFFD')) {
    return { file, skipped: '不是 UTF-8' };
  }
  const text = language.beforeParsing?.(written) ?? written;
  const languageId = languageForPath(file, text);
  if (language.misread?.test(text) || !language.extensions.some((extension) => languageForPath(`a${extension}`) === languageId)) {
    return { file, skipped: language.misread?.test(text) ? '解析器會看錯' : '其他語言' };
  }
  let partial;
  for (const grammar of language.grammarsFor(path.extname(file), text)) {
    const tree = (await parserFor(grammar, language.grammar)).parse(text);
    try {
      const { hasError } = tree.rootNode;
      const answered = { file, text, languageId, answers: answersIn(tree.rootNode, text.split('\n'), language), isName: hasError ? () => true : isInside(language.notParsed ? tree.rootNode.descendantsOfType(language.notParsed) : []), isPartial: hasError };
      if (!hasError) {
        return answered;
      }
      partial = !partial || answered.answers.length > partial.answers.length ? answered : partial;
    } finally {
      tree.delete();
    }
  }
  return partial;
}

export const treeSitterSources = LANGUAGES.map((language) => ({
  id: language.id,
  label: language.label,
  prepare: () => language.grammar && downloadedFile(language.grammar),
  defaultDirs: () => sampleDirs(language),
  filesIn: (dirs) => filesUnder(dirs, (file) => language.extensions.includes(path.extname(file).toLowerCase())),
  answerFor: (file, languageForPath) => answerFor(file, language, languageForPath),
  answerForText: (file, text, languageForPath) => answerForText(file, text, language, languageForPath),
}));
