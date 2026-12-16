import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const PROTO_LANGS = ['proto', 'proto3', 'protobuf'];
const BLOCK = String.raw`(?=\s*\{)`;

const rules: DetectionRule[] = [
  {
    id: 'proto-service',
    label: 'service Xxx {}',
    languages: PROTO_LANGS,
    pattern: String.raw`^[ \t]*service[ \t]+(?<name>[A-Za-z_]\w*)${BLOCK}`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'proto-rpc',
    label: 'service 內的 rpc Xxx(Req) returns (Resp)',
    languages: PROTO_LANGS,
    pattern: String.raw`^[ \t]*rpc[ \t]+(?<name>[A-Za-z_]\w*)[ \t]*\(`,
    kind: 'method',
    body: 'brace',
    within: ['class'],
  },
  {
    id: 'proto-message',
    label: 'message Xxx {}',
    languages: PROTO_LANGS,
    pattern: String.raw`^[ \t]*message[ \t]+(?<name>[A-Za-z_]\w*)${BLOCK}`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'proto-enum',
    label: 'enum Xxx {}',
    languages: PROTO_LANGS,
    pattern: String.raw`^[ \t]*enum[ \t]+(?<name>[A-Za-z_]\w*)${BLOCK}`,
    kind: 'class',
    body: 'brace',
  },
  {
    id: 'proto-oneof',
    label: 'message 內的 oneof xxx {}',
    languages: PROTO_LANGS,
    pattern: String.raw`^[ \t]*oneof[ \t]+(?<name>[A-Za-z_]\w*)${BLOCK}`,
    kind: 'block',
    body: 'brace',
  },
  {
    id: 'proto-extend',
    label: 'extend Xxx {}',
    languages: PROTO_LANGS,
    pattern: String.raw`^[ \t]*extend[ \t]+(?<name>\.?[A-Za-z_][\w.]*)${BLOCK}`,
    kind: 'block',
    body: 'brace',
  },
];

export const proto: LanguageDef = {
  syntax: { proto: 'proto', proto3: 'proto', protobuf: 'proto' },
  extensions: { '.proto': 'proto' },
  projectExtensions: ['proto'],
  rules,
};
