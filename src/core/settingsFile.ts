import { stripBom } from '../util/bom';
import { ConfigReader, SECTION } from './settings';

function skipTrivia(text: string, i: number): number {
  const n = text.length;
  while (i < n) {
    if (/\s/.test(text[i])) {
      i++;
    } else if (text[i] === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') {
        i++;
      }
    } else if (text[i] === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
    } else {
      break;
    }
  }
  return i;
}

export function stripJsonc(text: string): string {
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') {
        j += text[j] === '\\' ? 2 : 1;
      }
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      const next = skipTrivia(text, i);
      out += text.slice(i, next).includes('\n') ? '\n' : ' ';
      i = next;
    } else if (c === ',' && (text[skipTrivia(text, i + 1)] === '}' || text[skipTrivia(text, i + 1)] === ']')) {
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

export function parseSettingsJson(text: string): Record<string, unknown> | undefined {
  try {
    const v = JSON.parse(stripJsonc(stripBom(text)));
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

export function readerFromSettings(settings: Record<string, unknown> | undefined): ConfigReader {
  return <T>(key: string, fallback: T): T => {
    if (!settings) {
      return fallback;
    }
    const flat = `${SECTION}.${key}`;
    if (Object.prototype.hasOwnProperty.call(settings, flat)) {
      return settings[flat] as T;
    }
    let cur: unknown = settings;
    for (const part of flat.split('.')) {
      if (!cur || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, part)) {
        return fallback;
      }
      cur = (cur as Record<string, unknown>)[part];
    }
    return cur as T;
  };
}
