import { perl } from './answersPerl.mjs';
import { python } from './answersPython.mjs';
import { shell } from './answersShell.mjs';
import { treeSitterSources } from './answersTreeSitter.mjs';
import { typescript } from './answersTypescript.mjs';

export const SOURCES = [typescript, python, perl, shell, ...treeSitterSources];
