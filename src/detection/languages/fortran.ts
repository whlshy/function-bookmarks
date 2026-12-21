import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const FORTRAN_LANGS = ['FortranFreeForm', 'FortranFixedForm', 'fortran', 'fortran-modern', 'fortran_fixed-form'];
const F_SPEC = String.raw`(?:\([^()\r\n]*\)|\*(?:\([^()\r\n]*\)|\d+))?`;
const F_TYPE = String.raw`(?:(?:double[ \t]+(?:precision|complex)|integer|real|logical|complex|character|byte)${F_SPEC}|(?:type|class)[ \t]*\([^()\r\n]*\))`;
const F_FN_PREFIX = String.raw`(?:(?:pure|impure|elemental|recursive|non_recursive|module|${F_TYPE})[ \t]+){0,6}`;
const F_SUB_PREFIX = String.raw`(?:(?:pure|impure|elemental|recursive|non_recursive|module)[ \t]+){0,4}`;

const rules: DetectionRule[] = [
  {
    id: 'fortran-program',
    label: 'program xxx … end program',
    languages: FORTRAN_LANGS,
    pattern: String.raw`^[ \t]*program[ \t]+(?<name>[A-Za-z_]\w*)\b`,
    flags: 'i',
    kind: 'block',
    body: 'blockEnd',
  },
  {
    id: 'fortran-module',
    label: 'module xxx … end module',
    languages: FORTRAN_LANGS,
    pattern: String.raw`^[ \t]*module[ \t]+(?!procedure\b|subroutine\b|function\b|pure\b|impure\b|elemental\b|recursive\b|non_recursive\b|real\b|integer\b|logical\b|character\b|complex\b|double\b|byte\b|type\b|class\b)(?<name>[A-Za-z_]\w*)\b`,
    flags: 'i',
    kind: 'block',
    body: 'blockEnd',
  },
  {
    id: 'fortran-submodule',
    label: 'submodule (parent) xxx … end submodule',
    languages: FORTRAN_LANGS,
    pattern: String.raw`^[ \t]*submodule[ \t]*\([^)\r\n]+\)[ \t]*(?<name>[A-Za-z_]\w*)\b`,
    flags: 'i',
    kind: 'block',
    body: 'blockEnd',
  },
  {
    id: 'fortran-type',
    label: 'type :: Xxx … end type',
    languages: FORTRAN_LANGS,
    pattern: String.raw`^[ \t]*type(?:(?:[ \t]*,[^:\r\n]*|[ \t]*)::[ \t]*|[ \t]+(?!is[ \t]*\())(?<name>[A-Za-z_]\w*)\b`,
    flags: 'i',
    kind: 'class',
    body: 'blockEnd',
  },
  {
    id: 'fortran-interface',
    label: 'interface xxx … end interface',
    languages: FORTRAN_LANGS,
    pattern: String.raw`^[ \t]*(?:abstract[ \t]+)?interface(?:[ \t]+(?<name>(?:operator|assignment|read|write)[ \t]*\([^)\r\n]+\)|[A-Za-z_]\w*))?[ \t]*\r?$`,
    flags: 'i',
    nameTemplate: '${name|interface}',
    kind: 'block',
    body: 'blockEnd',
  },
  {
    id: 'fortran-subroutine',
    label: 'subroutine xxx(…) … end subroutine',
    languages: FORTRAN_LANGS,
    pattern: String.raw`^[ \t]*${F_SUB_PREFIX}subroutine[ \t]+(?<name>[A-Za-z_]\w*)\b`,
    flags: 'i',
    kind: 'function',
    body: 'blockEnd',
  },
  {
    id: 'fortran-function',
    label: 'function xxx(…) … end function',
    languages: FORTRAN_LANGS,
    pattern: String.raw`^[ \t]*${F_FN_PREFIX}function[ \t]+(?<name>[A-Za-z_]\w*)\b`,
    flags: 'i',
    kind: 'function',
    body: 'blockEnd',
  },
];

export const fortran: LanguageDef = {
  syntax: {
    FortranFreeForm: 'fortranFree',
    FortranFixedForm: 'fortranFixed',
    fortran: 'fortranFree',
    'fortran-modern': 'fortranFree',
    'fortran_fixed-form': 'fortranFixed',
  },
  extensions: {
    '.f90': 'FortranFreeForm',
    '.f95': 'FortranFreeForm',
    '.f03': 'FortranFreeForm',
    '.f08': 'FortranFreeForm',
    '.f': 'FortranFixedForm',
    '.for': 'FortranFixedForm',
    '.f77': 'FortranFixedForm',
  },
  projectExtensions: ['f90', 'F90', 'f95', 'F95', 'f03', 'F03', 'f08', 'F08', 'f', 'F', 'for', 'FOR', 'f77', 'F77'],
  rules,
};
