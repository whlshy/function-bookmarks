const HOLE_RE = /«([^«»]+)»/g;
const NAME = 'name';
const FIRST_COLUMN = '|';
const BUILT_IN = [NAME, FIRST_COLUMN];
const COST_PER_PART = 10;
const NAMES = ['f', 'get', 'a_b', 'end', 'ifA', 'classB', 'x'];

function partsOf(template) {
  const parts = [];
  let last = 0;
  for (const m of template.matchAll(HOLE_RE)) {
    parts.push(template.slice(last, m.index), { rule: m[1] });
    last = m.index + m[0].length;
  }
  return [...parts, template.slice(last)].filter((part) => part !== '');
}

function choiceOf(written) {
  const { text, after, symbol, isUnread = false } = typeof written === 'string' ? { text: written } : written;
  return { parts: partsOf(text), after: after === undefined ? [] : partsOf(after), symbol, isUnread };
}

function lengthOf(written) {
  return typeof written === 'string' ? written.length : [...written.parts, ...written.after].reduce((sum, part) => sum + (typeof part === 'string' ? part.length : COST_PER_PART), 0);
}

function holesOf(choice) {
  return [...choice.parts, ...choice.after].filter((part) => typeof part !== 'string');
}

function measured(rules) {
  const sizes = new Map(BUILT_IN.map((rule) => [rule, 1]));
  const sizeOf = (choice) => holesOf(choice).reduce((sum, { rule }) => sum + (sizes.get(rule) ?? Infinity), 1);
  for (let isChanged = true; isChanged; ) {
    isChanged = false;
    for (const [rule, choices] of rules) {
      const size = Math.min(...choices.filter(({ isUnread }) => !isUnread).map(sizeOf));
      if (size < (sizes.get(rule) ?? Infinity)) {
        sizes.set(rule, size);
        isChanged = true;
      }
    }
  }
  for (const choice of [...rules.values()].flat()) {
    choice.size = sizeOf(choice);
  }
  return sizes;
}

export function compiled({ rules: written, names = NAMES, ...grammar }) {
  const rules = new Map(Object.entries(written).map(([rule, choices]) => [rule, choices.map(choiceOf)]));
  const unknown = [...rules.values()].flat().flatMap(holesOf).map(({ rule }) => rule).filter((rule) => !rules.has(rule) && !BUILT_IN.includes(rule));
  if (unknown.length) {
    throw new Error(`${grammar.id} 的樣板用到沒有定義的「${[...new Set(unknown)].join('」「')}」。`);
  }
  const sizes = measured(rules);
  const endless = [...rules.keys()].filter((rule) => !sizes.has(rule));
  if (endless.length) {
    throw new Error(`${grammar.id} 的「${endless.join('」「')}」每一種寫法都會無限延伸，請加一種不包含自己的寫法。`);
  }
  return { ...grammar, rules, sizes, names };
}

function shared(budget, holes, sizes, random) {
  const needed = holes.map(({ rule }) => sizes.get(rule));
  const weights = holes.map(() => 1 + random.below(8));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const spare = budget - 1 - needed.reduce((sum, size) => sum + size, 0);
  return needed.map((size, i) => size + Math.floor((spare * weights[i]) / total));
}

export function derived(grammar, rule, budget, random, state) {
  if (rule === NAME) {
    return { rule, parts: [`${random.pick(grammar.names)}${state.next++}`], after: [] };
  }
  if (rule === FIRST_COLUMN) {
    return { rule, parts: [], after: [] };
  }
  const smallest = grammar.sizes.get(rule);
  const choice = random.pick(grammar.rules.get(rule).filter(({ size, isUnread }) => size <= Math.max(budget, smallest) && (state.allowsUnread || !isUnread)));
  const budgets = shared(Math.max(budget, choice.size), holesOf(choice), grammar.sizes, random);
  const filled = (part) => (typeof part === 'string' ? part : derived(grammar, part.rule, budgets.shift(), random, state));
  return { rule, parts: choice.parts.map(filled), after: choice.after.map(filled), symbol: choice.symbol };
}

const childrenOf = (node) => [...node.parts, ...node.after].filter((part) => typeof part !== 'string');

function firstName(node) {
  if (node.rule === NAME) {
    return node.parts[0];
  }
  for (const child of childrenOf(node)) {
    const name = firstName(child);
    if (name) {
      return name;
    }
  }
  return undefined;
}

export function rendered(tree, { indent: indentation = 'nested', newline = '\n', endsWithNewline = true, hidesNames = false } = {}) {
  let done = '';
  let line = '';
  let row = 0;
  let waiting = [];
  const symbols = [];
  const breakLine = () => {
    done += `${line}\n`;
    line = '';
    row++;
    const bodies = waiting;
    waiting = [];
    for (const body of bodies) {
      visitAll(body, '');
      breakLine();
    }
  };
  const write = (text, indent) => {
    const [first, ...others] = text.split('\n');
    line += first;
    for (const other of others) {
      breakLine();
      line = indent + other;
    }
  };
  const visitAll = (parts, indent) => {
    for (const part of parts) {
      if (typeof part === 'string') {
        write(part, indent);
      } else {
        visit(part, indentation === 'nested' && line.trim() === '' ? line : indent);
      }
    }
  };
  const visit = (node, indent) => {
    if (node.rule === FIRST_COLUMN) {
      line = line.trim();
      return;
    }
    const startLine = row;
    visitAll(hidesNames && node.rule === NAME ? [NAME] : node.parts, indent);
    if (node.after.length) {
      waiting.push(node.after);
    }
    if (node.symbol !== undefined) {
      symbols.push({ name: node.symbol + firstName(node), line: startLine, endLine: row });
    }
  };
  visit(tree, '');
  if (waiting.length || endsWithNewline) {
    breakLine();
  }
  const text = indentation === 'none' ? (done + line).replace(/^[ \t]+/gm, '') : done + line;
  return { text: text.replaceAll('\n', newline), symbols };
}

function costOf(node) {
  const own = [...node.parts, ...node.after].filter((part) => typeof part === 'string').join('').length;
  return childrenOf(node).reduce((sum, child) => sum + costOf(child), own + COST_PER_PART);
}

function replacedIn(node, target, replacement) {
  if (node === target) {
    return replacement;
  }
  const within = (part) => (typeof part === 'string' ? part : replacedIn(part, target, replacement));
  return { ...node, parts: node.parts.map(within), after: node.after.map(within) };
}

function widestFirst(tree) {
  const nodes = [tree];
  for (let i = 0; i < nodes.length; i++) {
    nodes.push(...childrenOf(nodes[i]));
  }
  return nodes;
}

function plainest(grammar, rule, state) {
  const inOrder = { below: () => 0, pick: (list) => list.reduce((best, other) => (lengthOf(other) < lengthOf(best) ? other : best)) };
  return derived(grammar, rule, 0, inOrder, state);
}

function rebuilt(grammar, node, choice, state) {
  const kept = childrenOf(node);
  const filled = (part) => {
    if (typeof part === 'string') {
      return part;
    }
    const at = kept.findIndex(({ rule }) => rule === part.rule);
    return at < 0 ? plainest(grammar, part.rule, state) : kept.splice(at, 1)[0];
  };
  return { rule: node.rule, parts: choice.parts.map(filled), after: choice.after.map(filled), symbol: choice.symbol };
}

function simplerThan(grammar, node, state) {
  if (!grammar.rules.has(node.rule)) {
    return [];
  }
  const inside = widestFirst(node).slice(1).filter(({ rule }) => rule === node.rule);
  const others = grammar.rules.get(node.rule).filter(({ isUnread }) => !isUnread).map((choice) => rebuilt(grammar, node, choice, state));
  const own = costOf(node);
  return [...others, ...inside]
    .map((other) => ({ other, cost: costOf(other) }))
    .filter(({ cost }) => cost < own)
    .sort((a, b) => a.cost - b.cost)
    .map(({ other }) => other);
}

export async function shrunk(grammar, tree, isStillWrong, maxTries) {
  const state = { next: 1000, allowsUnread: false };
  let tries = 0;
  const simplified = async (current) => {
    for (const node of widestFirst(current)) {
      for (const simpler of simplerThan(grammar, node, state)) {
        const next = replacedIn(current, node, simpler);
        if (tries++ < maxTries && (await isStillWrong(next))) {
          return next;
        }
      }
    }
    return undefined;
  };
  let current = tree;
  for (let next = tree; next && tries < maxTries; next = await simplified(current)) {
    current = next;
  }
  return current;
}
