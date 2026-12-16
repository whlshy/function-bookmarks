export interface PaletteColor {
  id: string;
  hex: string;
  theme: string;
}

export const DEFAULT_COLOR = 'teal';
export const FOREIGN_DEFAULT = 'purple';

export const PALETTE: PaletteColor[] = [
  { id: 'red', hex: '#F14C4C', theme: 'charts.red' },
  { id: 'orange', hex: '#F59E0B', theme: 'charts.orange' },
  { id: 'yellow', hex: '#E5C100', theme: 'charts.yellow' },
  { id: 'green', hex: '#3FB950', theme: 'charts.green' },
  { id: 'teal', hex: '#2BB5A0', theme: 'terminal.ansiCyan' },
  { id: 'blue', hex: '#3794FF', theme: 'charts.blue' },
  { id: 'purple', hex: '#A371F7', theme: 'charts.purple' },
  { id: 'pink', hex: '#E86BB6', theme: 'terminal.ansiMagenta' },
  { id: 'gray', hex: '#8B949E', theme: 'disabledForeground' },
];

export function paletteColor(id: string | undefined): PaletteColor | undefined {
  return id ? PALETTE.find((c) => c.id === id) : undefined;
}

export function effectiveColor(
  b: { color?: string; tags?: string[]; source?: unknown },
  tagColors: ReadonlyMap<string, string> | Record<string, string>,
): string | undefined {
  if (paletteColor(b.color)) {
    return b.color;
  }
  const get = (t: string) => (tagColors instanceof Map ? tagColors.get(t) : (tagColors as Record<string, string>)[t]);
  for (const t of b.tags ?? []) {
    const c = get(t);
    if (paletteColor(c)) {
      return c;
    }
  }
  return b.source ? FOREIGN_DEFAULT : undefined;
}

const CIRCLED = ['', '①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨'];

export function circled(n: number | undefined): string {
  return n && n >= 1 && n <= 9 ? CIRCLED[n] : '';
}

export function nextFreeNumber(used: Iterable<number | undefined>): number | undefined {
  const set = new Set(used);
  for (let n = 1; n <= 9; n++) {
    if (!set.has(n)) {
      return n;
    }
  }
  return undefined;
}

export type GutterKind = 'bookmark' | 'favorite' | 'lost';

export const LOST_HEX = '#8a8a8a';

const SHAPE = 'M4.5 1.5h7a1 1 0 0 1 1 1v12l-4.5-3-4.5 3v-12a1 1 0 0 1 1-1z';
const STAR = 'M8 4.2l.85 1.75 1.9.27-1.38 1.33.33 1.9L8 8.55l-1.7.9.33-1.9-1.38-1.33 1.9-.27z';

function textColor(hex: string): string {
  const v = parseInt(hex.slice(1), 16);
  const r = (v >> 16) & 255;
  const g = (v >> 8) & 255;
  const b = v & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 170 ? '#1F2328' : '#FFFFFF';
}

export function gutterSvg(kind: GutterKind, hex: string, n?: number): string {
  const fill = kind === 'lost' ? LOST_HEX : hex;
  const fg = textColor(fill);
  let inner = '';
  if (kind === 'lost') {
    inner = `<text x="8" y="9.6" text-anchor="middle" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="8.5" font-weight="700" fill="${fg}">?</text>`;
  } else if (n) {
    inner = `<text x="8" y="9.6" text-anchor="middle" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="8.5" font-weight="700" fill="${fg}">${n}</text>`;
  } else if (kind === 'favorite') {
    inner = `<path d="${STAR}" fill="${fg}"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><path d="${SHAPE}" fill="${fill}"/>${inner}</svg>`;
}

export function svgDataUri(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

export type ScrollbarMarker = 'left' | 'center' | 'right' | 'full' | 'off';

export const OVERVIEW_RULER_LANE = {
  left: 1,
  center: 2,
  right: 4,
  full: 7,
} as const;

export type OverviewRulerLaneValue = (typeof OVERVIEW_RULER_LANE)[keyof typeof OVERVIEW_RULER_LANE];

export interface OverviewRulerOptions {
  overviewRulerLane?: OverviewRulerLaneValue;
  overviewRulerColor?: string;
}

export function overviewRulerOptions(setting: unknown, color: string): OverviewRulerOptions {
  switch (setting) {
    case 'off':
      return {};
    case 'center':
      return { overviewRulerLane: OVERVIEW_RULER_LANE.center, overviewRulerColor: color };
    case 'right':
      return { overviewRulerLane: OVERVIEW_RULER_LANE.right, overviewRulerColor: color };
    case 'full':
      return { overviewRulerLane: OVERVIEW_RULER_LANE.full, overviewRulerColor: color };
    case 'left':
    default:
      return { overviewRulerLane: OVERVIEW_RULER_LANE.left, overviewRulerColor: color };
  }
}
