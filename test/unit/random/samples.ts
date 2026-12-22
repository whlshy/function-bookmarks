import * as fs from 'fs';
import * as path from 'path';
import { LANGUAGES } from '../../../src/detection/languages';
import { languageForPath } from '../../../src/util/paths';
import * as batch from '../batchLanguageSamples';
import * as extra from '../extraLanguageSamples';
import * as first from '../languageSamples';
import * as more from '../moreLanguageSamples';
import * as recent from '../newLanguageSamples';

export interface Sample {
  name: string;
  languageId: string;
  text: string;
}

const LANGUAGE_OF: Record<string, string> = {
  C: 'c',
  SHELL: 'shellscript',
  PROTO: 'proto',
  PG_SQL: 'sql',
  MYSQL: 'sql',
  TSQL: 'sql',
  ORACLE: 'sql',
  REACT: 'javascriptreact',
  MATLAB_LEGACY: 'matlab',
  FORTRAN_FREE: 'FortranFreeForm',
  FORTRAN_FIXED: 'FortranFixedForm',
  VERILOG: 'systemverilog',
  VBA_CLS: 'vba',
};

const FIXTURES = path.resolve(__dirname, '../../../../test/fixtures');

function walk(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

function fixtureSamples(): Sample[] {
  return walk(FIXTURES).flatMap((file) => {
    const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const name = path.relative(FIXTURES, file).split(path.sep).join('/');
    const languageId = languageForPath(name, text);
    return languageId ? [{ name, languageId, text }] : [];
  });
}

function constantSamples(): Sample[] {
  return Object.entries({ ...first, ...extra, ...more, ...recent, ...batch }).flatMap(([key, text]) => {
    if (typeof text !== 'string' || !key.endsWith('_SAMPLE')) {
      return [];
    }
    const base = key.slice(0, -'_SAMPLE'.length);
    return [{ name: key, languageId: LANGUAGE_OF[base] ?? base.toLowerCase(), text }];
  });
}

export const SAMPLES: Sample[] = [...constantSamples(), ...fixtureSamples()];

export const LANGUAGES_WITHOUT_SAMPLE: string[] = LANGUAGES.filter(
  (def) => !def.rules.every((r) => r.languages.length === 0) && !SAMPLES.some((s) => def.rules.some((r) => r.languages.includes(s.languageId))),
).map((def) => def.rules[0].id);
