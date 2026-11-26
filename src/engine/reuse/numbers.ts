/**
 * Texts that differ only in their numbers ("Table 3", "Table 4") need one translation, where grammar
 * does not care which number it is and the translation has each number as it was.
 */
const MARKER = /(\[(?:\/?[fh]\d+|o\d+\/|br\/)\])/;
const NUMBER = /\d+(?:[.,:/]\d+)*/g;

/** Whether the number at a place is part of a word, or has an ending. */
const isAttached = (text: string, start: number, end: number): boolean =>
  /[\p{L}\p{M}_]$|[\p{L}\p{M}_][-‐‑–.:/]$/u.test(text.slice(Math.max(0, start - 3), start)) || /^(?:[-‐‑–.:/']?[\p{L}\p{M}_]|[ºª])/u.test(text.slice(end, end + 3));

const rules = new Map<string, Intl.PluralRules>();
function pluralOf(value: number, language: string): string {
  let found = rules.get(language);
  if (!found) {
    try { found = new Intl.PluralRules(language); } catch { found = new Intl.PluralRules('en'); }
    rules.set(language, found);
  }
  return found.select(value);
}

const ELIDING = new Set(['it', 'en', 'es', 'ca']);

/** How the number sounds at its start, where the word before it depends on that. */
function soundOf(number: string, language: string): string {
  const digits = number.match(/^\d+/)![0];
  const base = language.split('-')[0];
  if (base === 'hu') return digits[0] === '5' || (digits[0] === '1' && digits.length % 3 === 1) ? 'az' : 'a';
  return ELIDING.has(base) && /^(?:8|11|18|1$)/.test(digits) ? digits.slice(0, 2) : '';
}

/** What has to be the same for grammar to be the same. */
function kindOf(number: string, from: string, to: string): string {
  const digits = number.replace(/\D/g, '');
  const sound = soundOf(number, to);
  if (digits === number) return [/^0\d/.test(number) ? `0${number.length}` : '', pluralOf(Number(digits), from), pluralOf(Number(digits), to), sound].join();
  const shape = number.replace(/\d/g, '0');
  // Nothing agrees with a date or a time.
  if (/[:/]|[.,].*[.,]/.test(number)) return `${shape},${sound}`;
  // The separator may be either of the two.
  const values = [Number(digits), Number(number.replace(',', '.'))];
  return [shape, ...values.flatMap((value) => [pluralOf(value, from), pluralOf(value, to)]), sound].join();
}

export interface NumberTemplate { key: string; numbers: string[] }

export function numberTemplate(text: string, from: string, to: string): NumberTemplate | null {
  const numbers: string[] = [];
  let attached = false;
  const key = text.normalize('NFC').split(MARKER).map((piece, i) => (i % 2 ? piece : piece.replace(NUMBER, (number, start: number) => {
    if (isAttached(piece, start, start + number.length)) attached = true;
    numbers.push(number);
    return `\0${kindOf(number, from, to)}\0`;
  }))).join('');
  return attached || !numbers.length ? null : { key, numbers };
}

/** The translation of a text with other numbers, or null where that would not be certain. */
export function applyNumbers(known: { numbers: string[]; text: string }, numbers: string[]): string | null {
  if (numbers.length !== known.numbers.length) return null;
  const replaced = new Map<string, string>();
  for (const [i, old] of known.numbers.entries()) {
    if ((replaced.get(old) ?? numbers[i]) !== numbers[i]) return null;
    replaced.set(old, numbers[i]);
  }
  const left = [...known.numbers];
  let fits = true;
  const text = known.text.split(MARKER).map((piece, i) => (i % 2 ? piece : piece.replace(NUMBER, (number, start: number) => {
    const at = left.indexOf(number);
    if (at < 0 || isAttached(piece, start, start + number.length)) { fits = false; return number; }
    left.splice(at, 1);
    return replaced.get(number)!;
  }))).join('');
  return fits && !left.length ? text : null;
}
