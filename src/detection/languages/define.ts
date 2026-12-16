import { DetectionRule, Syntax } from '../types';

export interface LanguageDef {
  syntax: Record<string, Syntax>;
  extensions: Record<string, string>;
  filenames?: Record<string, string>;
  filenamePatterns?: Record<string, string>;
  projectExtensions: string[];
  projectFilenames?: string[];
  rules: DetectionRule[];
}
