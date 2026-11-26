/** Tells text a translator could change from text that is the same in every language. */

const MARKER = /\[(?:\/?[fh]\d+|o\d+\/|br\/)\]/g;

/** Units and currencies that are written alike, and never a word of their own. */
const UNITS = new Set(['kg', 'mg', 'km', 'cm', 'mm', 'nm', 'dm', 'ml', 'cl', 'dl', 'hl', 'kw', 'kwh', 'mw', 'mwh', 'gb', 'mb', 'kb', 'tb', 'ghz', 'mhz', 'khz', 'hz', 'kcal', 'kj', 'kpa', 'rpm', 'dpi', 'km/h', 'm/s', 'm²', 'm³', 'km²', 'cm²', '°c', '°f', 'µg', 'ph',
  'eur', 'ron', 'huf', 'usd', 'gbp', 'chf', 'pln', 'czk', 'bgn', 'uah']);
const SINGLE_UNITS = new Set(['m', 'g', 'l', 't', 'w', 'v', 'a', 'h', 's', 'k', 'c', 'j', 'n']);
const ADDRESS = /^(?:[a-z][a-z0-9+.-]*:\/\/\S+|www\.\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|[a-z]:\\\S*|\\\\\S+)[.,;]?$/i;
const ROMAN = /^(?=[IVXLCDM])M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/;
/** Scripts in which one character is a word. */
const IDEOGRAPH = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;

/** Roman numbers that are words in some language. */
const WORDS_LIKE_ROMAN = new Set(['I', 'MIX', 'DI', 'MI', 'VI', 'MM', 'CD', 'DC', 'LI', 'CIVIL', 'DM', 'CC', 'MC', 'XL', 'L', 'C', 'D', 'M', 'V', 'X', 'DIM', 'LID', 'MILD', 'VIM', 'DIX']);

function isCode(token: string): boolean {
  if (ADDRESS.test(token)) return true;
  const bare = token.replace(/^[^\p{L}\p{N}°µ#]+|[^\p{L}\p{N}²³%!]+$/gu, '');
  if (!/\p{L}/u.test(bare)) return true;
  if (UNITS.has(bare.toLowerCase())) return true;
  // Codes have digits, and their letters are capitals: A4-2026/12, RO49, H2O.
  if (/\d/.test(bare)) return !/\p{Ll}/u.test(bare) || /^v\d[\d.]*$/.test(bare);
  return /^#[A-Z/0]+!?$/.test(bare);
}

const isRoman = (token: string): boolean => {
  const parts = token.replace(/[.,;:)(]+/g, '').split(/[-–—/]/);
  return parts.every((part) => ROMAN.test(part));
};

/** Whether there is anything in a text, with or without markers, that a translator may change. */
export function isWorthTranslating(marked: string): boolean {
  const text = marked.replace(MARKER, '').trim();
  if (!/\p{L}/u.test(text)) return false;
  if (IDEOGRAPH.test(text)) return true;
  const tokens = text.split(/\s+/);
  if (!/\p{L}\p{M}*\p{L}/u.test(text)) return false;
  const hasNumber = tokens.some((token) => /\d/.test(token));
  return !tokens.every((token) => {
    if (isCode(token)) return true;
    const bare = token.replace(/[^\p{L}²³]/gu, '');
    if (hasNumber && SINGLE_UNITS.has(bare.toLowerCase())) return true;
    // Blocks of capitals only belong to a code beside blocks with digits: RO49 AAAA 1B31.
    if (hasNumber && tokens.length > 2 && /^\p{Lu}{3,}$/u.test(token) && tokens.filter((item) => /\d/.test(item)).length >= 2) return true;
    return isRoman(token) && (tokens.length > 1 || /[.–—-]/.test(token) || !WORDS_LIKE_ROMAN.has(token));
  });
}
