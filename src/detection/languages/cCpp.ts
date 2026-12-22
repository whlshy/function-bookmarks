import { DetectionRule } from '../types';
import { LanguageDef } from './define';
import { GENERIC } from './fragments';

const C_LANGS = ['c', 'cpp', 'cuda-cpp', 'objective-c', 'objective-cpp'];
const TYPE_BODY = String.raw`(?=[ \t]*(?:final\b[ \t]*)?(?::[^;{}()=]*)?\s*\{)`;
const C_KW =
  'if|else|for|while|do|switch|case|default|return|sizeof|alignof|decltype|catch|try|throw|new|delete|goto|using|typedef|namespace|template|static_assert|co_return|co_await|co_yield';
const HAS_BODY = String.raw`(?=(?:[^;{}()]|\{[^;{}]*\}|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*\)[^;{}]*\{)`;
const C_TYPE = String.raw`[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*(?:${GENERIC})?`;
const C_NAME = String.raw`(?:[A-Za-z_]\w*(?:${GENERIC})?::)*(?:~?[A-Za-z_]\w*|operator[ \t]*(?:\(\)|[^\s(]+))`;
const C_FUNCTION = String.raw`^[ \t]*(?!(?:${C_KW})\b)(?:${C_TYPE}[ \t*&]+)+(?!(?:${C_KW})\b)(?<name>${C_NAME})[ \t]*\(${HAS_BODY}`;

const rules: DetectionRule[] = [
  {
    id: 'cpp-namespace',
    label: 'namespace xxx {}',
    languages: C_LANGS,
    pattern: String.raw`^[ \t]*(?:inline[ \t]+)?namespace[ \t]+(?<name>[A-Za-z_][\w:]*)(?=[^;{}]*\{)`,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'cpp-class',
    label: 'class／struct／union xxx {}',
    languages: C_LANGS,
    pattern: String.raw`^[ \t]*(?:template[ \t]*<[^\n]*>[ \t]*)?(?:typedef[ \t]+)?(?:class|struct|union)[ \t]+(?:(?:alignas\([^)\n]*\)|__declspec\([^)\n]*\)|__attribute__\(\([^\n]*?\)\)|[A-Z][A-Z0-9_]*_(?:API|EXPORT|DLL)[A-Z0-9_]*)[ \t]+)*(?<name>[A-Za-z_]\w*)${TYPE_BODY}`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'cpp-enum',
    label: 'enum (class) xxx {}',
    languages: C_LANGS,
    pattern: String.raw`^[ \t]*(?:typedef[ \t]+)?enum(?:[ \t]+(?:class|struct))?[ \t]+(?<name>[A-Za-z_]\w*)${TYPE_BODY}`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'cpp-method',
    label: 'class 內的 type xxx() {}',
    languages: C_LANGS,
    pattern: C_FUNCTION,
    kind: 'method',
    body: 'brace',
    within: ['class'],
  },
  {
    id: 'cpp-ctor',
    label: 'class 內的建構子 Xxx() {}',
    languages: C_LANGS,
    pattern: String.raw`^[ \t]*(?:(?:explicit|inline|constexpr|virtual)[ \t]+)*(?!(?:${C_KW})\b)(?<name>~?[A-Za-z_]\w*)[ \t]*\(${HAS_BODY}`,
    kind: 'method',
    body: 'brace',
    within: ['class'],
  },
  {
    id: 'cpp-function',
    label: 'type xxx() {}、type Class::xxx() {}',
    languages: C_LANGS,
    pattern: C_FUNCTION,
    kind: 'function',
    body: 'brace',
  },
  {
    id: 'cpp-qualified',
    label: 'Class::Class() {}（類別外的建構子、解構子）',
    languages: C_LANGS,
    pattern: String.raw`^[ \t]*(?:(?:inline|constexpr)[ \t]+)?(?<name>(?:[A-Za-z_]\w*(?:${GENERIC})?::)+~?[A-Za-z_]\w*)[ \t]*\(${HAS_BODY}`,
    kind: 'method',
    body: 'brace',
  },
];

export const cCpp: LanguageDef = {
  syntax: { c: 'cpp', cpp: 'cpp', 'cuda-cpp': 'cpp', 'objective-c': 'cpp', 'objective-cpp': 'cpp' },
  extensions: { '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.cc': 'cpp', '.cxx': 'cpp', '.c++': 'cpp', '.hpp': 'cpp', '.hh': 'cpp', '.hxx': 'cpp', '.ipp': 'cpp', '.inl': 'cpp', '.cu': 'cuda-cpp', '.cuh': 'cuda-cpp', '.m': 'objective-c', '.mm': 'objective-cpp' },
  projectExtensions: ['c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'cu', 'cuh', 'm', 'mm'],
  rules,
};
