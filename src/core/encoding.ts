import { stripBom } from '../util/bom';

const VSCODE_TO_DECODER: Record<string, string> = {
  utf8: 'utf-8',
  utf8bom: 'utf-8',
  utf16le: 'utf-16le',
  utf16be: 'utf-16be',
  big5: 'big5',
  big5hkscs: 'big5',
  gbk: 'gbk',
  gb2312: 'gbk',
  gb18030: 'gb18030',
  shiftjis: 'shift_jis',
  eucjp: 'euc-jp',
  euckr: 'euc-kr',
  iso2022jp: 'iso-2022-jp',
  windows1250: 'windows-1250',
  cp1250: 'windows-1250',
  windows1251: 'windows-1251',
  cp1251: 'windows-1251',
  windows1252: 'windows-1252',
  cp1252: 'windows-1252',
  windows1253: 'windows-1253',
  cp1253: 'windows-1253',
  windows1254: 'windows-1254',
  cp1254: 'windows-1254',
  windows1255: 'windows-1255',
  cp1255: 'windows-1255',
  windows1256: 'windows-1256',
  cp1256: 'windows-1256',
  windows1257: 'windows-1257',
  cp1257: 'windows-1257',
  windows1258: 'windows-1258',
  cp1258: 'windows-1258',
  windows874: 'windows-874',
  cp874: 'windows-874',
  iso88591: 'windows-1252',
  iso88592: 'iso-8859-2',
  iso88593: 'iso-8859-3',
  iso88594: 'iso-8859-4',
  iso88595: 'iso-8859-5',
  iso88596: 'iso-8859-6',
  iso88597: 'iso-8859-7',
  iso88598: 'iso-8859-8',
  iso885910: 'iso-8859-10',
  iso885913: 'iso-8859-13',
  iso885914: 'iso-8859-14',
  iso885915: 'iso-8859-15',
  koi8r: 'koi8-r',
  koi8u: 'koi8-u',
  macroman: 'macintosh',
  ibm866: 'ibm866',
  cp866: 'ibm866',
};

const ESCAPE = 0x1b;

type DecoderInstance = InstanceType<typeof TextDecoder>;

const utf8Decoder = new TextDecoder('utf-8');
const decoderCache = new Map<string, DecoderInstance | null>();

export function normalizeEncodingName(encoding: string): string {
  return encoding.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function isDefaultUtf8Encoding(encoding: string | undefined): boolean {
  if (!encoding) {
    return true;
  }
  const norm = normalizeEncodingName(encoding);
  return norm === '' || norm === 'utf8' || norm === 'utf8bom';
}

export function toTextDecoderLabel(vscodeEncoding: string): string | undefined {
  return VSCODE_TO_DECODER[normalizeEncodingName(vscodeEncoding)];
}

export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

export function isPureAscii(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0 || b === ESCAPE || b >= 0x80) {
      return false;
    }
  }
  return true;
}

export function detectBom(bytes: Uint8Array): { encoding: 'utf-8' | 'utf-16le' | 'utf-16be'; offset: number } | undefined {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { encoding: 'utf-8', offset: 3 };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { encoding: 'utf-16le', offset: 2 };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { encoding: 'utf-16be', offset: 2 };
  }
  return undefined;
}

function getDecoder(label: string): DecoderInstance | undefined {
  if (label === 'utf-8') {
    return utf8Decoder;
  }
  const cached = decoderCache.get(label);
  if (cached !== undefined) {
    return cached ?? undefined;
  }
  try {
    const dec = new TextDecoder(label);
    decoderCache.set(label, dec);
    return dec;
  } catch {
    decoderCache.set(label, null);
    return undefined;
  }
}

export function decodeBytes(bytes: Uint8Array, encoding?: string): string | undefined {
  const bom = detectBom(bytes);
  if (bom) {
    const dec = getDecoder(bom.encoding);
    return dec ? stripBom(dec.decode(bytes.subarray(bom.offset))) : undefined;
  }
  const norm = encoding ? normalizeEncodingName(encoding) : '';
  if (norm !== 'utf16le' && norm !== 'utf16be' && isPureAscii(bytes)) {
    return utf8Decoder.decode(bytes);
  }
  if (isDefaultUtf8Encoding(encoding)) {
    return stripBom(utf8Decoder.decode(bytes));
  }
  const label = toTextDecoderLabel(encoding!);
  if (!label) {
    return undefined;
  }
  const dec = getDecoder(label);
  return dec ? stripBom(dec.decode(bytes)) : undefined;
}

const REPLACEMENT_CHARACTER = '\uFFFD';
const CAN_ENCODE_REPLACEMENT = ['utf-8', 'utf-16le', 'utf-16be', 'gb18030'];

export function isGarbled(bytes: Uint8Array, text: string): boolean {
  if (!text.includes(REPLACEMENT_CHARACTER)) {
    return false;
  }
  return !CAN_ENCODE_REPLACEMENT.some((label) => {
    try {
      return new TextDecoder(label, { fatal: true }).decode(bytes) === text;
    } catch {
      return false;
    }
  });
}

function readEncodingProp(obj: Record<string, unknown>): string | undefined {
  if (typeof obj['files.encoding'] === 'string' && obj['files.encoding'].trim()) {
    return obj['files.encoding'];
  }
  const files = obj.files;
  if (files && typeof files === 'object' && !Array.isArray(files)) {
    const enc = (files as Record<string, unknown>).encoding;
    if (typeof enc === 'string' && enc.trim()) {
      return enc;
    }
  }
  return undefined;
}

export function encodingFromSettings(settings: Record<string, unknown> | undefined, languageId?: string): string | undefined {
  if (!settings) {
    return undefined;
  }
  if (languageId) {
    const langBlock = settings[`[${languageId}]`];
    if (langBlock && typeof langBlock === 'object' && !Array.isArray(langBlock)) {
      const langEnc = readEncodingProp(langBlock as Record<string, unknown>);
      if (langEnc) {
        return langEnc;
      }
    }
  }
  return readEncodingProp(settings);
}
