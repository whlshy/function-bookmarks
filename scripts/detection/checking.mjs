import { shownPath } from './common.mjs';

export function flat(symbols) {
  return symbols.flatMap((s) => [s, ...flat(s.children)]);
}

function shortName(name) {
  return name.split('::').pop();
}

function describesSame(symbol, answer) {
  if (answer.column !== undefined && symbol.nameStartCol !== answer.column) {
    return false;
  }
  return [symbol.name, shortName(symbol.name)].includes(answer.name) && (answer.line === undefined || symbol.nameLine === answer.line);
}

export async function problemsIn({ answers, isName, rangeProblem }, found) {
  const unmatched = [...found];
  const problems = [];
  for (const answer of answers) {
    const same = unmatched.filter((s) => describesSame(s, answer));
    const match = same.find((s) => answer.endLine === undefined || s.endLine === answer.endLine) ?? same[0];
    if (match) {
      unmatched.splice(unmatched.indexOf(match), 1);
    }
    if (!match && answer.optional) {
      continue;
    }
    if (!match) {
      problems.push({ line: answer.line ?? answer.endLine, what: `沒有偵測到 ${answer.name}` });
    } else if (answer.endLine !== undefined && match.endLine !== answer.endLine) {
      problems.push({ line: match.nameLine, what: `${answer.name} 的結尾應該在第 ${answer.endLine + 1} 行，偵測成第 ${match.endLine + 1} 行` });
    }
  }
  problems.push(...unmatched.filter((s) => !isName(s)).map((s) => ({ line: s.nameLine, what: `${s.name} 不是函式或類別，卻被偵測到` })));
  if (rangeProblem) {
    const ranges = await Promise.all(found.map(async (s) => ({ line: s.nameLine, what: await rangeProblem(s) })));
    problems.push(...ranges.filter(({ what }) => what));
  }
  return problems;
}

export function problemsOf(answered, { detectSymbols, BUILTIN_RULES }) {
  return problemsIn(answered, flat(detectSymbols(answered.text, answered.languageId, BUILTIN_RULES).symbols));
}

export async function* answersOneByOne(source, files, { languageForPath }) {
  for (const file of files) {
    yield await source.answerFor(file, languageForPath);
  }
}

export async function checkAnswers(allAnswers, engine) {
  const checked = { files: 0, functions: 0, partial: 0, problems: [], skipped: {} };
  for await (const answered of allAnswers) {
    if (answered.skipped) {
      checked.skipped[answered.skipped] = (checked.skipped[answered.skipped] ?? 0) + 1;
      continue;
    }
    checked.files++;
    checked.partial += answered.isPartial ? 1 : 0;
    checked.functions += answered.answers.length;
    for (const { line, what } of await problemsOf(answered, engine)) {
      checked.problems.push(`${shownPath(answered.file)}${line === undefined ? '' : `:${line + 1}`}　${what}`);
    }
  }
  return checked;
}

export function summed(parts) {
  const skipped = {};
  for (const [reason, n] of parts.flatMap((part) => Object.entries(part.skipped))) {
    skipped[reason] = (skipped[reason] ?? 0) + n;
  }
  const total = (key) => parts.reduce((sum, part) => sum + part[key], 0);
  return { files: total('files'), functions: total('functions'), partial: total('partial'), problems: parts.flatMap((part) => part.problems), skipped };
}
