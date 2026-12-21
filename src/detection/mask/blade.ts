import { blank } from './common';

const BLADE_SKIP_RE = /\{\{--|<!--|<\?php\b|(?<![\w@])@(?:php(?![\w(]|[ \t]*\()|verbatim\b)/g;
const BLADE_CLOSE: Record<string, { close: string; whenMissing: 'rest' | 'ignore' }> = {
  '{{--': { close: '--}}', whenMissing: 'rest' },
  '<!--': { close: '-->', whenMissing: 'rest' },
  '<?php': { close: '?>', whenMissing: 'rest' },
  '@php': { close: '@endphp', whenMissing: 'ignore' },
  '@verbatim': { close: '@endverbatim', whenMissing: 'ignore' },
};

export function maskBlade(text: string): string {
  const out = text.split('');
  BLADE_SKIP_RE.lastIndex = 0;
  for (let m = BLADE_SKIP_RE.exec(text); m; m = BLADE_SKIP_RE.exec(text)) {
    const { close, whenMissing } = BLADE_CLOSE[m[0]];
    const at = text.indexOf(close, m.index + m[0].length);
    if (at === -1 && whenMissing === 'ignore') {
      continue;
    }
    const stop = at === -1 ? text.length : at + close.length;
    blank(out, text, m.index, stop);
    BLADE_SKIP_RE.lastIndex = stop;
  }
  return out.join('');
}
