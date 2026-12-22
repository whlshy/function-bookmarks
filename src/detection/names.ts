export const LETTERS = [
  '\\u00AA\\u00B5\\u00BA\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u037D\\u037F-\\u0386\\u0388-\\u03F5\\u03F7-\\u0559\\u0560-\\u0588\\u05D0-\\u05F2',
  '\\u0620-\\u064A\\u066E-\\u06D3\\u06D5\\u06E5-\\u06EF\\u06FA-\\u06FF\\u0710-\\u07B1\\u07CA-\\u07F5\\u07FA\\u0800-\\u0828\\u0840-\\u0858\\u0860-\\u088E',
  '\\u08A0-\\u08C9\\u0904-\\u0961\\u0971-\\u09E1\\u09F0\\u09F1\\u09FC\\u0A05-\\u0A5E\\u0A72-\\u0A74\\u0A85-\\u0AE1\\u0AF9-\\u0B61\\u0B71-\\u0BD0',
  '\\u0C05-\\u0C61\\u0C80\\u0C85-\\u0CE1\\u0CF1-\\u0D61\\u0D7A-\\u0DC6\\u0E01-\\u0E33\\u0E40-\\u0E46\\u0E81-\\u0EC6\\u0EDC-\\u0F00\\u0F40-\\u0F6C',
  '\\u0F88-\\u0F8C\\u1000-\\u103F\\u1050-\\u108E\\u10A0-\\u10FA\\u10FC-\\u135A\\u1380-\\u13FD\\u1401-\\u166C\\u166F-\\u167F\\u1681-\\u169A\\u16A0-\\u16EA',
  '\\u16EE-\\u1731\\u1740-\\u17B3\\u17D7\\u17DC\\u1820-\\u191E\\u1950-\\u19C9\\u1A00-\\u1A16\\u1A20-\\u1A54\\u1AA7\\u1B05-\\u1B4C\\u1B83-\\u1BAF',
  '\\u1BBA-\\u1BE5\\u1C00-\\u1C23\\u1C4D-\\u1C4F\\u1C5A-\\u1C7D\\u1C80-\\u1CBF\\u1CE9-\\u1FFC\\u2071\\u207F\\u2090-\\u209C\\u2102-\\u213F\\u2145-\\u2149',
  '\\u214E-\\u2188\\u2C00-\\u2CF3\\u2D00-\\u2D6F\\u2D80-\\u2DDE\\u3005-\\u3007\\u3021-\\u3029\\u3031-\\u303C\\u3041-\\u309F\\u30A1-\\u30FA\\u30FC-\\uA4FD',
  '\\uA500-\\uA60C\\uA610-\\uA61F\\uA62A-\\uA66E\\uA67F-\\uA6EF\\uA717-\\uA822\\uA840-\\uA873\\uA882-\\uA8B3\\uA8F2-\\uA8F7\\uA8FB\\uA8FD\\uA8FE',
  '\\uA90A-\\uA925\\uA930-\\uA946\\uA960-\\uA9B2\\uA9CF\\uA9E0-\\uA9EF\\uA9FA-\\uAA4B\\uAA60-\\uAADD\\uAAE0-\\uAAEA\\uAAF2-\\uABE2\\uAC00-\\uFB28',
  '\\uFB2A-\\uFD3D\\uFD50-\\uFDFB\\uFE70-\\uFEFC\\uFF21-\\uFF3A\\uFF41-\\uFF5A\\uFF66-\\uFFDC',
].join('');

export const LETTERS_AND_DIGITS = [
  '\\u00AA\\u00B5\\u00B7-\\u00BA\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u037D\\u037F-\\u03F5\\u03F7-\\u0559\\u0560-\\u0588\\u0591-\\u05BD\\u05BF',
  '\\u05C1\\u05C2\\u05C4\\u05C5\\u05C7-\\u05F2\\u0610-\\u061A\\u0620-\\u0669\\u066E-\\u06D3\\u06D5-\\u06DC\\u06DF-\\u06FF\\u0710-\\u07F5\\u07FA-\\u07FD',
  '\\u0800-\\u082D\\u0840-\\u085B\\u0860-\\u088E\\u0897-\\u08E1\\u08E3-\\u0963\\u0966-\\u096F\\u0971-\\u09F1\\u09FC\\u09FE-\\u0A75\\u0A81-\\u0AEF',
  '\\u0AF9-\\u0BEF\\u0C00-\\u0C6F\\u0C80-\\u0C83\\u0C85-\\u0DF3\\u0E01-\\u0E3A\\u0E40-\\u0E4E\\u0E50-\\u0E59\\u0E81-\\u0F00\\u0F18-\\u0F39\\u0F3E-\\u0F84',
  '\\u0F86-\\u0FC6\\u1000-\\u1049\\u1050-\\u10FA\\u10FC-\\u135F\\u1369-\\u13FD\\u1401-\\u166C\\u166F-\\u167F\\u1681-\\u169A\\u16A0-\\u16EA\\u16EE-\\u1734',
  '\\u1740-\\u17D3\\u17D7\\u17DC-\\u17E9\\u180B-\\u180D\\u180F-\\u193B\\u1946-\\u1A1B\\u1A20-\\u1A99\\u1AA7\\u1AB0-\\u1B4C\\u1B50-\\u1B59\\u1B6B-\\u1B73',
  '\\u1B80-\\u1BF3\\u1C00-\\u1C37\\u1C40-\\u1C7D\\u1C80-\\u1CBF\\u1CD0-\\u1CD2\\u1CD4-\\u1FFC\\u200C\\u200D\\u203F\\u2040\\u2054\\u2071\\u207F',
  '\\u2090-\\u209C\\u20D0-\\u213F\\u2145-\\u2149\\u214E-\\u2188\\u2C00-\\u2CF3\\u2D00-\\u2D6F\\u2D7F-\\u2DFF\\u3005-\\u3007\\u3021-\\u302F\\u3031-\\u303C',
  '\\u3041-\\u309F\\u30A1-\\uA4FD\\uA500-\\uA60C\\uA610-\\uA66F\\uA674-\\uA67D\\uA67F-\\uA6F1\\uA717-\\uA82C\\uA840-\\uA873\\uA880-\\uA8C5\\uA8D0-\\uA8F7',
  '\\uA8FB\\uA8FD-\\uA92D\\uA930-\\uA953\\uA960-\\uA9C0\\uA9CF-\\uA9D9\\uA9E0-\\uAA59\\uAA60-\\uAADD\\uAAE0-\\uAAEF\\uAAF2-\\uABEA\\uABEC-\\uFB28',
  '\\uFB2A-\\uFD3D\\uFD50-\\uFDFB\\uFE00-\\uFE0F\\uFE20-\\uFE2F\\uFE33\\uFE34\\uFE4D-\\uFE4F\\uFE70-\\uFEFC\\uFF10-\\uFF19\\uFF21-\\uFF3A\\uFF3F-\\uFF5A',
  '\\uFF65-\\uFFDC',
].join('');

const NAME_CHAR = new RegExp(`[\\w${LETTERS_AND_DIGITS}]`);
const NAME_START = new RegExp(`[A-Za-z_${LETTERS}]`);
const AT_WORD_END = `(?![\\w${LETTERS_AND_DIGITS}])`;
const AT_WORD_START = `(?<![\\w${LETTERS_AND_DIGITS}])`;
const STARTS_WITH_LETTER = /^(?:\((?:\?(?::|<\w+>))?)*[A-Za-z]/;
const TOKEN = /\\[\s\S]|\[(?:\\[\s\S]|[^\]\\])*\]|[\s\S]/g;
const ONLY_LOWERCASE = '[a-z]';

export function isNameChar(ch: string | undefined): boolean {
  return ch !== undefined && NAME_CHAR.test(ch);
}

export function isNameStart(ch: string | undefined): boolean {
  return ch !== undefined && NAME_START.test(ch);
}

function widenClass(token: string): string {
  if (token === ONLY_LOWERCASE || token.includes('\\W')) {
    return token;
  }
  return token.replace(/\\w|A-Z|a-z/, (found) => (token.includes('\\w') ? LETTERS_AND_DIGITS : LETTERS) + found);
}

const widened = new Map<string, string>();

export function withAllLetters(source: string): string {
  let out = widened.get(source);
  if (out === undefined) {
    out = source.replace(TOKEN, (token, at: number) => {
      if (token === '\\w') {
        return `[\\w${LETTERS_AND_DIGITS}]`;
      }
      if (token === '\\b') {
        return STARTS_WITH_LETTER.test(source.slice(at + 2)) ? AT_WORD_START : AT_WORD_END;
      }
      return token[0] === '[' ? widenClass(token) : token;
    });
    widened.set(source, out);
  }
  return out;
}

export function allLetters(re: RegExp): RegExp {
  return new RegExp(withAllLetters(re.source), re.flags);
}
