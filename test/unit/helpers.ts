import * as assert from 'assert';
import { BUILTIN_RULES } from '../../src/detection/languages';
import { detectSymbols, mergeRules } from '../../src/detection/engine';
import { DetectedSymbol, DetectionRule } from '../../src/detection/types';

export interface Outline {
  [label: string]: Outline;
}

export function outline(symbols: DetectedSymbol[], withLines = true): Outline {
  const o: Outline = {};
  for (const s of symbols) {
    const key = withLines ? `${s.kind} ${s.name}@${s.startLine}-${s.endLine}` : `${s.kind} ${s.name}`;
    o[key] = outline(s.children, withLines);
  }
  return o;
}

export const DEFAULT_RULES = mergeRules(BUILTIN_RULES, [], ['html-id']);

export function detect(text: string, languageId: string, rules: DetectionRule[] = DEFAULT_RULES) {
  return detectSymbols(text, languageId, rules);
}

export function lines(...ls: string[]): string {
  return ls.join('\n');
}

function withChildren(symbols: readonly DetectedSymbol[]): DetectedSymbol[] {
  return symbols.flatMap((s) => [s, ...withChildren(s.children)]);
}

const MAX_CHECKED_IN_CRLF = 50_000;

export function ranges(languageId: string, ...ls: string[]): string[] {
  const rangesOf = (text: string) => withChildren(detect(text, languageId).symbols).map((s) => `${s.path} ${s.startLine + 1}-${s.endLine + 1}`);
  const text = `${ls.join('\n')}\n`;
  const found = rangesOf(text);
  if (text.length < MAX_CHECKED_IN_CRLF) {
    assert.deepStrictEqual(rangesOf(text.replace(/\r?\n/g, '\r\n')), found, `換行是 CRLF 時結果不同（${languageId}）`);
  }
  return found;
}

export function names(languageId: string, ...ls: string[]): string[] {
  return withChildren(detect(`${ls.join('\n')}\n`, languageId).symbols).map((s) => s.path);
}
