import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const WS = String.raw`(?:[ \t]|\\[ \t]*\r?\n(?:[ \t]*\r?\n)*)+`;
const FLAGS = String.raw`(?:${WS}--[^\s\\]+)*`;

const rules: DetectionRule[] = [
  {
    id: 'dockerfile-stage-as',
    label: 'FROM image AS stage',
    languages: ['dockerfile'],
    pattern: String.raw`^[ \t]*FROM${FLAGS}${WS}(?!--)[^\s\\]+${WS}AS${WS}(?<name>[A-Za-z0-9_][\w.-]*)`,
    flags: 'i',
    kind: 'block',
    body: 'heading',
  },
  {
    id: 'dockerfile-stage',
    label: 'FROM image',
    languages: ['dockerfile'],
    pattern: String.raw`^[ \t]*FROM${FLAGS}${WS}(?!--)(?<name>[^\s\\]+)(?=[ \t\r\n\\]|$)(?!${WS}AS(?=[ \t\r\n\\]|$))`,
    flags: 'i',
    kind: 'block',
    body: 'heading',
  },
];

export const dockerfile: LanguageDef = {
  syntax: { dockerfile: 'dockerfile' },
  extensions: { '.dockerfile': 'dockerfile', '.containerfile': 'dockerfile' },
  filenames: { Dockerfile: 'dockerfile', Containerfile: 'dockerfile' },
  filenamePatterns: { 'Dockerfile.*': 'dockerfile', 'Containerfile.*': 'dockerfile' },
  patternsBeforeExtension: true,
  projectExtensions: ['dockerfile', 'containerfile'],
  projectFilenames: ['Dockerfile', 'Dockerfile.*', 'Containerfile', 'Containerfile.*'],
  rules,
};
