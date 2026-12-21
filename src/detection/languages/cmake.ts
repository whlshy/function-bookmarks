import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const rules: DetectionRule[] = [
  {
    id: 'cmake-function',
    label: 'function(name …)',
    languages: ['cmake'],
    pattern: String.raw`^[ \t]*function[ \t]*\(\s*(?<name>[A-Za-z_][\w.-]*)`,
    end: String.raw`^[ \t]*endfunction[ \t]*(?:\([^)]*\))?`,
    flags: 'i',
    kind: 'function',
    body: 'pair',
  },
  {
    id: 'cmake-macro',
    label: 'macro(name …)',
    languages: ['cmake'],
    pattern: String.raw`^[ \t]*macro[ \t]*\(\s*(?<name>[A-Za-z_][\w.-]*)`,
    end: String.raw`^[ \t]*endmacro[ \t]*(?:\([^)]*\))?`,
    flags: 'i',
    kind: 'macro',
    body: 'pair',
  },
];

export const cmake: LanguageDef = {
  syntax: { cmake: 'cmake' },
  extensions: { '.cmake': 'cmake' },
  filenames: { 'CMakeLists.txt': 'cmake' },
  projectExtensions: ['cmake'],
  projectFilenames: ['CMakeLists.txt'],
  rules,
};
