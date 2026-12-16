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
