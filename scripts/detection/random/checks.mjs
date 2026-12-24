import * as fs from 'fs';
import * as path from 'path';
import { problemsOf } from '../checking.mjs';
import { OUT } from '../common.mjs';
import { SOURCES } from '../sources.mjs';
import { compiled, derived, rendered, shrunk } from './grammar.mjs';
import { GRAMMARS } from './grammars/index.mjs';
import { seeded, seedFrom } from './seeded.mjs';

const SIZES = [30, 80, 200, 500];
const UNREAD_SHARE = 0.2;
const JUDGED_EVERY = 20;
const INDENTS = { needed: ['nested'], 'all or none': ['nested', 'nested', 'none'], any: ['nested', 'nested', 'nested', 'none', 'partial'] };
const TRIES = { inProcess: 4000, byProgram: 200 };
const ready = new Map();

function grammarAt(at) {
  if (!ready.has(at)) {
    ready.set(at, compiled(GRAMMARS[at]));
  }
  return ready.get(at);
}

export function written(at, number, seed) {
  const grammar = grammarAt(at);
  const random = seeded(seedFrom(seed, grammar.id, grammar.extension, number));
  const allowsUnread = random.chance(UNREAD_SHARE);
  const tree = derived(grammar, grammar.start, random.pick(SIZES), random, { next: 1, allowsUnread });
  const layout = { indent: random.pick(INDENTS[grammar.indents ?? 'any']), newline: random.chance(0.25) ? '\r\n' : '\n', endsWithNewline: random.chance(0.9) };
  return { grammar, tree, layout, allowsUnread };
}

async function answersFromProgram(source, program, extension, texts) {
  const dir = fs.mkdtempSync(path.join(OUT, 'random-'));
  try {
    for (const [i, text] of texts.entries()) {
      fs.writeFileSync(path.join(dir, `a${i}${extension}`), text);
    }
    const answers = [];
    for await (const answered of source.answersInFolder(program, dir)) {
      answers[Number(/\d+/.exec(path.basename(answered.file))[0])] = answered;
    }
    return texts.map((text, i) => ({ ...answers[i], text }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function answersByParser(grammar, program, texts, { languageForPath }) {
  const source = SOURCES.find(({ id }) => id === grammar.id);
  if (source.answersInFolder) {
    return answersFromProgram(source, program, grammar.extension, texts);
  }
  return Promise.all(texts.map((text) => source.answerForText(`a${grammar.extension}`, text, languageForPath)));
}

function withKnownSymbols(answered, symbols) {
  const isAnswered = ({ name, line }) => answered.answers.some((answer) => answer.name === name && answer.line === line);
  return { ...answered, answers: [...answered.answers, ...symbols.filter((symbol) => !isAnswered(symbol))] };
}

async function answersFor(grammar, program, programs, engine) {
  if (grammar.knowsSymbols) {
    const file = `a${grammar.extension}`;
    return programs.map(({ text, symbols }) => ({ file, text, languageId: engine.languageForPath(file, text), answers: symbols, isName: () => false }));
  }
  const answers = await answersByParser(grammar, program, programs.map(({ text }) => text), engine);
  return answers.map((answered, i) => (answered.skipped ? answered : withKnownSymbols(answered, programs[i].symbols)));
}

async function isLegal(grammar, program, text, engine) {
  const source = SOURCES.find(({ id }) => id === grammar.id);
  if (source.isValid) {
    return source.isValid(program, text);
  }
  const [{ skipped, isPartial }] = await answersByParser(grammar, program, [text], engine);
  return !skipped && !isPartial;
}

async function checked(grammar, program, answered, engine, isJudged = false) {
  if (answered.skipped) {
    return { isUnread: true, wasJudged: true, functions: 0, problems: [] };
  }
  const problems = await problemsOf(answered, engine);
  const wasJudged = !grammar.knowsSymbols || problems.length > 0 || isJudged;
  if (grammar.knowsSymbols && wasJudged && !(await isLegal(grammar, program, answered.text, engine))) {
    return { isUnread: true, wasJudged, functions: 0, problems: [] };
  }
  return { isPartial: answered.isPartial, wasJudged, functions: answered.answers.length, problems };
}

export async function checkPrograms(items, { programs, seed }, engine) {
  const results = [];
  for (const at of new Set(items.map((item) => item.at))) {
    const made = items.filter((item) => item.at === at).map((item) => ({ ...item, ...written(at, item.number, seed) }));
    const { grammar } = made[0];
    const texts = made.map(({ tree, layout }) => rendered(tree, layout));
    const answers = await answersFor(grammar, programs[grammar.id], texts, engine);
    for (const [i, { number, allowsUnread }] of made.entries()) {
      results.push({ at, number, allowsUnread, ...(await checked(grammar, programs[grammar.id], answers[i], engine, number % JUDGED_EVERY === 0)) });
    }
  }
  return results;
}

export async function simplest({ at, number }, { programs, seed }, engine) {
  const { grammar, tree, layout } = written(at, number, seed);
  const program = programs[grammar.id];
  const problemsWith = async (candidate, how) => {
    const [answered] = await answersFor(grammar, program, [rendered(candidate, how)], engine);
    return (await checked(grammar, program, answered, engine)).problems;
  };
  const isWrong = async (candidate, how) => (await problemsWith(candidate, how)).length > 0;
  const source = SOURCES.find(({ id }) => id === grammar.id);
  const small = await shrunk(grammar, tree, (candidate) => isWrong(candidate, layout), source.answersInFolder ? TRIES.byProgram : TRIES.inProcess);
  const plain = { indent: 'nested', newline: '\n', endsWithNewline: true };
  let kept = layout;
  for (const key of Object.keys(plain)) {
    const simpler = { ...kept, [key]: plain[key] };
    kept = (await isWrong(small, simpler)) ? simpler : kept;
  }
  return { at, number, layout: kept, text: rendered(small, kept).text, outline: rendered(small, { ...kept, hidesNames: true }).text, original: rendered(tree, layout).text, problems: await problemsWith(small, kept) };
}
