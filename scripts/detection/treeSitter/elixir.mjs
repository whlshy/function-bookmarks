import { childOf, field, isCode, onOneLine } from './nodes.mjs';

const MODULES = ['defmodule', 'defprotocol', 'defimpl'];
const FUNCTIONS = ['def', 'defp', 'defmacro', 'defmacrop', 'defguard', 'defguardp', 'defdelegate', 'defn', 'defnp'];
const TESTS = ['describe', 'test'];

function calledName(call) {
  const target = field(call, 'target');
  if (target.type === 'call') {
    return calledName(target);
  }
  return target.text === 'unquote' ? call : target;
}

function functionName(head) {
  switch (head?.type) {
    case 'identifier':
      return head;
    case 'block':
      return functionName(head.namedChildren.find(isCode));
    case 'call':
      return calledName(head);
    case 'binary_operator': {
      const operator = field(head, 'operator');
      const left = field(head, 'left');
      if (operator.type === '=' && left.type !== 'identifier') {
        return undefined;
      }
      const isRangeWithStep = operator.type === '//' && left.type === 'binary_operator' && field(left, 'operator').type === '..';
      return operator.type === 'when' || isRangeWithStep ? functionName(left) : operator;
    }
    case 'unary_operator':
      return field(head, 'operator');
    default:
      return undefined;
  }
}

function testName(argument) {
  const text = argument?.type === 'binary_operator' ? testName(field(argument, 'left')) : argument;
  return text?.type === 'string' ? text : undefined;
}

function isHeadOfDefinition(call) {
  const macro = call.parent?.type === 'arguments' ? field(call.parent.parent, 'target') : undefined;
  return FUNCTIONS.includes(macro?.text) && call.parent.namedChildren.find(isCode).id === call.id;
}

function givesBody(argument) {
  return !argument || ['keywords', 'list'].includes(argument.type) || field(argument, 'target')?.text === 'unquote';
}

function isPlainCall(call, last) {
  return childOf(call, 'arguments').text.startsWith('(') && !childOf(call, 'do_block') && last.type !== 'keywords';
}

function described(call) {
  const macro = field(call, 'target');
  const given = childOf(call, 'arguments')?.namedChildren.filter(isCode) ?? [];
  const [first, second] = given;
  if (macro?.type !== 'identifier' || !first || isHeadOfDefinition(call)) {
    return undefined;
  }
  if (MODULES.includes(macro.text)) {
    return { name: onOneLine(first.text), at: first, group: 'class', optional: !/^(?:[A-Z]|__MODULE__\b)/.test(first.text) };
  }
  if (FUNCTIONS.includes(macro.text)) {
    const at = givesBody(second) ? functionName(first) : undefined;
    return at && { name: onOneLine(at.text), at, group: 'function' };
  }
  const text = TESTS.includes(macro.text) && !isPlainCall(call, given.at(-1)) ? testName(first) : undefined;
  return text?.namedChildCount ? { name: onOneLine(text.text.slice(1, -1), ' '), at: text.firstNamedChild, group: 'block', optional: text.text.startsWith('"""') } : undefined;
}

function withClausesMerged(tree) {
  const answers = new Map();
  const lastIn = new Map();
  const around = [];
  for (const node of tree.rootNode.descendantsOfType('call')) {
    const found = described(node);
    if (!found) {
      continue;
    }
    while (around.length && around[around.length - 1].endIndex <= node.startIndex) {
      around.pop();
    }
    const owner = around[around.length - 1]?.id;
    const previous = lastIn.get(owner);
    around.push(node);
    if (previous?.group === 'function' && found.group === 'function' && previous.name === found.name) {
      previous.end = node;
      continue;
    }
    lastIn.set(owner, found);
    answers.set(node.id, found);
  }
  return answers;
}

const answersOf = new WeakMap();

export const elixir = {
  id: 'elixir',
  label: 'Elixir',
  projects: [
    ['elixir-lang/elixir', 'v1.16.1'],
    ['phoenixframework/phoenix', 'v1.7.11'],
    ['elixir-ecto/ecto', 'v3.11.1'],
    ['elixir-nx/nx', 'v0.7.1'],
    ['rrrene/credo', 'v1.7.5'],
    ['absinthe-graphql/absinthe', 'v1.7.6'],
    ['livebook-dev/livebook', 'v0.12.1'],
    ['phoenixframework/phoenix_live_view', 'v0.20.10'],
  ],
  extensions: ['.ex', '.exs'],
  grammarsFor: () => ['elixir'],
  misread: /^(?:defmodule| +(?:alias|import)) <%|~[A-Z]+\[[^\]\n]*(?<!\\)(?:\\\\)+\]/m,
  types: ['call'],
  describe(node) {
    if (!answersOf.has(node.tree)) {
      answersOf.set(node.tree, withClausesMerged(node.tree));
    }
    return answersOf.get(node.tree).get(node.id);
  },
};
