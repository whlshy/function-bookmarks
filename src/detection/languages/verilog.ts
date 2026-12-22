import { DetectionRule } from '../types';
import { LanguageDef } from './define';

const SV_LANGS = ['verilog', 'systemverilog'];
const SV_QUAL = String.raw`(?:(?:virtual|static|local|protected)[ \t]+)*`;
const SV_FN_NAME = String.raw`(?![ \t])(?:(?:\[(?:[^\[\]\r\n]|\[[^\[\]\r\n]*\])*\]|#[ \t]*\([^()\r\n]*\)|[^()\[\];=\r\n])*(?<=[ \t\]]))?(?<name>[A-Za-z_]\w*(?:::[A-Za-z_]\w*)?)(?=[ \t]*[(;])`;
const SV_FN = String.raw`^[ \t]*${SV_QUAL}function[ \t]+${SV_FN_NAME}`;
const SV_TASK = String.raw`^[ \t]*${SV_QUAL}task[ \t]+(?:(?:automatic|static)[ \t]+)?(?<name>[A-Za-z_]\w*(?:::[A-Za-z_]\w*)?)(?=[ \t]*[(;])`;
const SV_EXT_PREFIX = String.raw`(?:(?:extern|pure)[ \t]+)+${SV_QUAL}`;
const SV_EXT_FN = String.raw`^[ \t]*${SV_EXT_PREFIX}function[ \t]+${SV_FN_NAME}`;
const SV_EXT_TASK = String.raw`^[ \t]*${SV_EXT_PREFIX}task[ \t]+(?:(?:automatic|static)[ \t]+)?(?<name>[A-Za-z_]\w*(?:::[A-Za-z_]\w*)?)(?=[ \t]*[(;])`;
const SV_DPI_PREFIX = String.raw`^[ \t]*import[ \t]+"[^"\r\n]*"[ \t]+(?:(?:pure|context)[ \t]+)*(?:"[^"\r\n]*"[ \t]*=[ \t]*)?`;

const rules: DetectionRule[] = [
  {
    id: 'verilog-module',
    label: 'module xxx … endmodule',
    languages: SV_LANGS,
    pattern: String.raw`^[ \t]*(?:\(\*[^*\r\n]*\*\)[ \t]*)*(?:macro)?module[ \t]+(?:(?:static|automatic)[ \t]+)?(?<name>[A-Za-z_]\w*)\b`,
    end: String.raw`\bendmodule\b`,
    kind: 'class',
    body: 'pair',
  },
  {
    id: 'verilog-interface',
    label: 'interface xxx … endinterface',
    languages: SV_LANGS,
    pattern: String.raw`^[ \t]*interface[ \t]+(?!class\b)(?:(?:static|automatic)[ \t]+)?(?<name>[A-Za-z_]\w*)\b`,
    end: String.raw`\bendinterface\b`,
    kind: 'class',
    body: 'pair',
  },
  {
    id: 'verilog-package',
    label: 'package xxx … endpackage',
    languages: SV_LANGS,
    pattern: String.raw`^[ \t]*package[ \t]+(?:(?:static|automatic)[ \t]+)?(?<name>[A-Za-z_]\w*)\b`,
    end: String.raw`\bendpackage\b`,
    kind: 'block',
    body: 'pair',
  },
  {
    id: 'verilog-class',
    label: 'class xxx … endclass',
    languages: SV_LANGS,
    pattern: String.raw`^[ \t]*(?:(?:virtual|interface)[ \t]+)*class[ \t]+(?<name>[A-Za-z_]\w*)\b`,
    end: String.raw`\bendclass\b`,
    kind: 'class',
    body: 'pair',
  },
  {
    id: 'verilog-program',
    label: 'program xxx … endprogram',
    languages: SV_LANGS,
    pattern: String.raw`^[ \t]*program[ \t]+(?:(?:static|automatic)[ \t]+)?(?<name>[A-Za-z_]\w*)\b`,
    end: String.raw`\bendprogram\b`,
    kind: 'block',
    body: 'pair',
  },
  {
    id: 'verilog-method',
    label: 'module／interface／class 內的 function … endfunction',
    languages: SV_LANGS,
    pattern: SV_FN,
    end: String.raw`\bendfunction\b`,
    kind: 'method',
    body: 'pair',
    within: ['class'],
  },
  {
    id: 'verilog-function',
    label: 'function … endfunction',
    languages: SV_LANGS,
    pattern: SV_FN,
    end: String.raw`\bendfunction\b`,
    kind: 'function',
    body: 'pair',
  },
  {
    id: 'verilog-task-method',
    label: 'module／interface／class 內的 task … endtask',
    languages: SV_LANGS,
    pattern: SV_TASK,
    end: String.raw`\bendtask\b`,
    kind: 'method',
    body: 'pair',
    within: ['class'],
  },
  {
    id: 'verilog-task',
    label: 'task … endtask',
    languages: SV_LANGS,
    pattern: SV_TASK,
    end: String.raw`\bendtask\b`,
    kind: 'function',
    body: 'pair',
  },
  {
    id: 'verilog-extern-method',
    label: 'class 內的 extern／pure virtual function',
    languages: SV_LANGS,
    pattern: SV_EXT_FN,
    kind: 'method',
    body: 'line',
    within: ['class'],
  },
  {
    id: 'verilog-extern-function',
    label: 'extern／pure virtual function',
    languages: SV_LANGS,
    pattern: SV_EXT_FN,
    kind: 'function',
    body: 'line',
  },
  {
    id: 'verilog-extern-task-method',
    label: 'class 內的 extern／pure virtual task',
    languages: SV_LANGS,
    pattern: SV_EXT_TASK,
    kind: 'method',
    body: 'line',
    within: ['class'],
  },
  {
    id: 'verilog-extern-task',
    label: 'extern／pure virtual task',
    languages: SV_LANGS,
    pattern: SV_EXT_TASK,
    kind: 'function',
    body: 'line',
  },
  {
    id: 'verilog-dpi-function',
    label: 'import "DPI-C" function',
    languages: SV_LANGS,
    pattern: String.raw`${SV_DPI_PREFIX}function[ \t]+${SV_FN_NAME}`,
    kind: 'function',
    body: 'line',
  },
  {
    id: 'verilog-dpi-task',
    label: 'import "DPI-C" task',
    languages: SV_LANGS,
    pattern: String.raw`${SV_DPI_PREFIX}task[ \t]+(?:(?:automatic|static)[ \t]+)?(?<name>[A-Za-z_]\w*)(?=[ \t]*[(;])`,
    kind: 'function',
    body: 'line',
  },
];

export const verilog: LanguageDef = {
  syntax: { verilog: 'verilog', systemverilog: 'verilog' },
  extensions: { '.v': 'verilog', '.vh': 'verilog', '.sv': 'systemverilog', '.svh': 'systemverilog' },
  projectExtensions: ['v', 'vh', 'sv', 'svh'],
  rules,
};
