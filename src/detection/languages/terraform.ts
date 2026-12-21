import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const TF_LANGS = ['terraform', 'opentofu'];
const ID = String.raw`[A-Za-z_][\w-]*`;
const OPEN = String.raw`(?=(?:[ \t\r\n]|\/\*(?:[^*]|\*(?!\/))*\*\/)*\{)`;

const rules: DetectionRule[] = [
  {
    id: 'tf-resource',
    label: 'resource "type" "name" {}',
    languages: TF_LANGS,
    pattern: String.raw`^[ \t]*resource[ \t]+"(?<type>${ID})"[ \t]+"(?<name>${ID})"${OPEN}`,
    nameTemplate: '${type}.${name}',
    matchRaw: true,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'tf-data',
    label: 'data "type" "name" {}',
    languages: TF_LANGS,
    pattern: String.raw`^[ \t]*data[ \t]+"(?<type>${ID})"[ \t]+"(?<name>${ID})"${OPEN}`,
    nameTemplate: 'data.${type}.${name}',
    matchRaw: true,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'tf-ephemeral',
    label: 'ephemeral "type" "name" {}',
    languages: TF_LANGS,
    pattern: String.raw`^[ \t]*ephemeral[ \t]+"(?<type>${ID})"[ \t]+"(?<name>${ID})"${OPEN}`,
    nameTemplate: 'ephemeral.${type}.${name}',
    matchRaw: true,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'tf-variable',
    label: 'variable "name" {}',
    languages: TF_LANGS,
    pattern: String.raw`^[ \t]*variable[ \t]+"(?<name>${ID})"${OPEN}`,
    nameTemplate: 'var.${name}',
    matchRaw: true,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'tf-module',
    label: 'module "name" {}',
    languages: TF_LANGS,
    pattern: String.raw`^[ \t]*module[ \t]+"(?<name>${ID})"${OPEN}`,
    nameTemplate: 'module.${name}',
    matchRaw: true,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'tf-output',
    label: 'output "name" {}',
    languages: TF_LANGS,
    pattern: String.raw`^[ \t]*output[ \t]+"(?<name>${ID})"${OPEN}`,
    nameTemplate: 'output.${name}',
    matchRaw: true,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'tf-provider',
    label: 'provider "name" {}',
    languages: TF_LANGS,
    pattern: String.raw`^[ \t]*provider[ \t]+"(?<name>${ID})"${OPEN}`,
    nameTemplate: 'provider.${name}',
    matchRaw: true,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'tf-check',
    label: 'check "name" {}',
    languages: TF_LANGS,
    pattern: String.raw`^[ \t]*check[ \t]+"(?<name>${ID})"${OPEN}`,
    nameTemplate: 'check.${name}',
    matchRaw: true,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'tf-block',
    label: 'locals／terraform／import／moved／removed {}',
    languages: TF_LANGS,
    pattern: String.raw`^[ \t]*(?<name>locals|terraform|import|moved|removed)${OPEN}`,
    kind: 'block',
    body: 'brace',
  },
];

export const terraform: LanguageDef = {
  syntax: { terraform: 'terraform', opentofu: 'terraform' },
  extensions: { '.tf': 'terraform', '.tofu': 'opentofu' },
  projectExtensions: ['tf', 'tofu'],
  rules,
};
