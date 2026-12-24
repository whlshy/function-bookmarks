export const LETTERS = [
  '\\u00AA\\u00B5\\u00BA\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u037D\\u037F-\\u0386\\u0388-\\u03F5\\u03F7-\\u0559\\u0560-\\u0588\\u058B\\u058C\\u0590',
  '\\u05C8-\\u05F2\\u05F5-\\u05FF\\u0620-\\u064A\\u066E-\\u06D3\\u06D5\\u06E5-\\u06EF\\u06FA-\\u06FF\\u070E\\u0710-\\u07BF\\u07CA-\\u07F5\\u07FA-\\u07FC',
  '\\u0800-\\u082F\\u083F-\\u085D\\u085F-\\u088F\\u0892-\\u08C9\\u0904-\\u0961\\u0971-\\u09E5\\u09F0\\u09F1\\u09FC\\u09FF-\\u0A65\\u0A72-\\u0A74',
  '\\u0A77-\\u0AE5\\u0AF2-\\u0B65\\u0B71-\\u0BE5\\u0BFB-\\u0C65\\u0C70-\\u0C76\\u0C80\\u0C85-\\u0CE5\\u0CF0-\\u0D65\\u0D7A-\\u0DE5\\u0DF0\\u0DF1',
  '\\u0DF5-\\u0E3E\\u0E40-\\u0E46\\u0E5C-\\u0ECF\\u0EDA-\\u0F00\\u0F40-\\u0F70\\u0F88-\\u0FCD\\u0FDB-\\u103F\\u1050-\\u108E\\u10A0-\\u10FA\\u10FC-\\u135C',
  '\\u137D-\\u13FF\\u1401-\\u166C\\u166F-\\u167F\\u1681-\\u169A\\u169D-\\u16EA\\u16EE-\\u1731\\u1737-\\u17B3\\u17D7\\u17DC-\\u17DF\\u17EA-\\u17FF',
  '\\u181A-\\u1943\\u1950-\\u19CF\\u19DB-\\u1A1D\\u1A20-\\u1A7E\\u1A8A-\\u1A8F\\u1A9A-\\u1A9F\\u1AA7\\u1AAE-\\u1B4D\\u1B83-\\u1BAF\\u1BBA-\\u1BFB',
  '\\u1C00-\\u1C3A\\u1C4A-\\u1C4F\\u1C5A-\\u1C7D\\u1C80-\\u1CBF\\u1CC8-\\u1CCF\\u1CE9-\\u1FFF\\u2071\\u207F\\u2090-\\u209C\\u2102-\\u213F\\u2145-\\u2149',
  '\\u214E-\\u2188\\u2C00-\\u2CF8\\u2D00-\\u2D6F\\u2D71-\\u2DDF\\u2E9A-\\u2FEF\\u3005-\\u3007\\u3021-\\u3029\\u3031-\\u303C\\u3040-\\u309F\\u30A1-\\u30FA',
  '\\u30FC-\\uA4FD\\uA500-\\uA60C\\uA610-\\uA61F\\uA62A-\\uA66E\\uA67F-\\uA6EF\\uA6F8-\\uA82F\\uA83A-\\uA873\\uA878-\\uA8CD\\uA8DA-\\uA8F7\\uA8FB',
  '\\uA8FD\\uA8FE\\uA90A-\\uA925\\uA930-\\uA95E\\uA960-\\uA9B2\\uA9CE\\uA9CF\\uA9DA-\\uA9DD\\uA9E0-\\uA9EF\\uA9FA-\\uAA4F\\uAA5A\\uAA5B\\uAA60-\\uAADD',
  '\\uAAE0-\\uAAEA\\uAAF2-\\uABE2\\uABEE\\uABEF\\uABFA-\\uFB28\\uFB2A-\\uFD3D\\uFD50-\\uFDFB\\uFE70-\\uFEFE\\uFF00\\uFF21-\\uFF3A\\uFF41-\\uFF5A',
  '\\uFF66-\\uFFDF\\uFFE7\\uFFEF',
].join('');

export const LETTERS_AND_DIGITS = [
  '\\u00AA\\u00B5\\u00B7-\\u00BA\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u037D\\u037F-\\u03F5\\u03F7-\\u0559\\u0560-\\u0588\\u058B\\u058C\\u0590-\\u05BD',
  '\\u05BF\\u05C1\\u05C2\\u05C4\\u05C5\\u05C7-\\u05F2\\u05F5-\\u05FF\\u0610-\\u061A\\u0620-\\u0669\\u066E-\\u06D3\\u06D5-\\u06DC\\u06DF-\\u06FF\\u070E',
  '\\u0710-\\u07F5\\u07FA-\\u07FD\\u0800-\\u082F\\u083F-\\u085D\\u085F-\\u088F\\u0892-\\u08E1\\u08E3-\\u0963\\u0966-\\u096F\\u0971-\\u09F1\\u09FC',
  '\\u09FE-\\u0A75\\u0A77-\\u0AEF\\u0AF2-\\u0BEF\\u0BFB-\\u0C76\\u0C80-\\u0C83\\u0C85-\\u0DF3\\u0DF5-\\u0E3E\\u0E40-\\u0E4E\\u0E50-\\u0E59\\u0E5C-\\u0F00',
  '\\u0F18-\\u0F39\\u0F3E-\\u0F84\\u0F86-\\u0FCD\\u0FDB-\\u1049\\u1050-\\u10FA\\u10FC-\\u135F\\u1369-\\u13FF\\u1401-\\u166C\\u166F-\\u167F\\u1681-\\u169A',
  '\\u169D-\\u16EA\\u16EE-\\u1734\\u1737-\\u17D3\\u17D7\\u17DC-\\u17FF\\u180B-\\u180D\\u180F-\\u1943\\u1946-\\u1A1D\\u1A20-\\u1A9F\\u1AA7\\u1AAE-\\u1B4D',
  '\\u1B50-\\u1B59\\u1B6B-\\u1B73\\u1B80-\\u1BFB\\u1C00-\\u1C3A\\u1C40-\\u1C7D\\u1C80-\\u1CBF\\u1CC8-\\u1CD2\\u1CD4-\\u1FFF\\u200C\\u200D\\u203F\\u2040',
  '\\u2054\\u2071\\u207F\\u2090-\\u209C\\u20D0-\\u213F\\u2145-\\u2149\\u214E-\\u2188\\u2C00-\\u2CF8\\u2D00-\\u2D6F\\u2D71-\\u2DFF\\u2E9A-\\u2FEF',
  '\\u3005-\\u3007\\u3021-\\u302F\\u3031-\\u303C\\u3040-\\u309F\\u30A1-\\uA4FD\\uA500-\\uA60C\\uA610-\\uA66F\\uA674-\\uA67D\\uA67F-\\uA6F1\\uA6F8-\\uA82F',
  '\\uA83A-\\uA873\\uA878-\\uA8CD\\uA8D0-\\uA8F7\\uA8FB\\uA8FD-\\uA92D\\uA930-\\uA95E\\uA960-\\uA9C0\\uA9CE-\\uA9DD\\uA9E0-\\uAA5B\\uAA60-\\uAADD',
  '\\uAAE0-\\uAAEF\\uAAF2-\\uABEA\\uABEC-\\uFB28\\uFB2A-\\uFD3D\\uFD50-\\uFDFB\\uFE00-\\uFE0F\\uFE20-\\uFE2F\\uFE33\\uFE34\\uFE4D-\\uFE4F\\uFE70-\\uFEFE',
  '\\uFF00\\uFF10-\\uFF19\\uFF21-\\uFF3A\\uFF3F-\\uFF5A\\uFF65-\\uFFDF\\uFFE7\\uFFEF',
].join('');

const ASCII_NAME_CHAR = /\w/;
const NAME_CHAR = new RegExp(`[\\w${LETTERS_AND_DIGITS}]`);
const NAME_START = new RegExp(`[A-Za-z_${LETTERS}]`);
const AT_WORD_END = `(?![\\w${LETTERS_AND_DIGITS}])`;
const AT_WORD_START = `(?<![\\w${LETTERS_AND_DIGITS}])`;
const STARTS_WITH_LETTER = /^(?:\((?:\?(?::|<\w+>))?)*(?:[A-Za-z]|\\w|\[(?!\^)[^\]]*(?:[A-Za-z]-[A-Za-z]|\\w))/;
const TOKEN = /\\[\s\S]|\[(?:\\[\s\S]|[^\]\\])*\]|[\s\S]/g;
const ONLY_LOWERCASE = '[a-z]';
const NOT_ASCII_RE = /[\u0080-\uffff]/;

export function isNameChar(ch: string | undefined): boolean {
  return ch !== undefined && (ch < '\u0080' ? ASCII_NAME_CHAR.test(ch) : NAME_CHAR.test(ch));
}

export function isNameStart(ch: string | undefined): boolean {
  return ch !== undefined && NAME_START.test(ch);
}

interface Letters {
  letters: string;
  lettersAndDigits: string;
  atWordStart: string;
  atWordEnd: string;
  converted: Map<string, string>;
}

const ALL_LETTERS: Letters = { letters: LETTERS, lettersAndDigits: LETTERS_AND_DIGITS, atWordStart: AT_WORD_START, atWordEnd: AT_WORD_END, converted: new Map() };
const ASCII_LETTERS: Letters = { letters: '', lettersAndDigits: '', atWordStart: String.raw`(?<!\w)`, atWordEnd: String.raw`(?!\w)`, converted: new Map() };

function convert(source: string, { letters, lettersAndDigits, atWordStart, atWordEnd, converted }: Letters): string {
  let out = converted.get(source);
  if (out === undefined) {
    const inClass = (token: string) =>
      token === ONLY_LOWERCASE || token.includes('\\W') ? token : token.replace(/\\w|A-Z|a-z/, (found) => (token.includes('\\w') ? lettersAndDigits : letters) + found);
    out = source.replace(TOKEN, (token, at: number) => {
      if (token === '\\w') {
        return `[\\w${lettersAndDigits}]`;
      }
      if (token === '\\b') {
        return STARTS_WITH_LETTER.test(source.slice(at + 2)) ? atWordStart : atWordEnd;
      }
      return token[0] === '[' ? inClass(token) : token;
    });
    converted.set(source, out);
  }
  return out;
}

export function withAllLetters(source: string): string {
  return convert(source, ALL_LETTERS);
}

export function withAsciiLetters(source: string): string {
  return convert(source, ASCII_LETTERS);
}

export function isAscii(text: string): boolean {
  return !NOT_ASCII_RE.test(text);
}

export function allLetters(re: RegExp): RegExp {
  return new RegExp(withAllLetters(re.source), re.flags);
}
