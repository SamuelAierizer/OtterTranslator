/** Words a person prescribed: how a term must be translated, and which wrong translations to replace. */

export interface Term {
  source: string;
  target: string;
  /** Translations that are known to be wrong; they are replaced by `target`. */
  wrong?: string[];
  /** Only checked afterwards; never sent to the provider. */
  checkOnly?: boolean;
}

const MAX_LENGTH = 400;
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A word on its own: not inside a longer word. */
const word = (text: string): string => `(?<![\\p{L}\\p{N}])${escape(text)}(?![\\p{L}\\p{N}])`;
/**
 * A word with grammatical endings: Hungarian and Romanian add case and article endings
 * (`egyházközség` → `egyházközségnek`, `parohia` → `parohiei`). With `trim`, a long word may also
 * lose up to two final letters before its ending. Short words must match exactly.
 */
const inflected = (text: string, trim: boolean): string => text.trim().split(/\s+/u).map((part) => {
  const letters = [...part].length;
  if (letters < 4 || !/\p{L}$/u.test(part)) return escape(part);
  const cut = trim ? (letters >= 6 ? 2 : letters >= 5 ? 1 : 0) : 0;
  return `${escape([...part].slice(0, letters - cut).join(''))}\\p{L}{0,${cut + 6}}`;
}).join('\\s+');
const inflectedWord = (text: string, trim: boolean): string => `(?<![\\p{L}\\p{N}])${inflected(text, trim)}(?![\\p{L}\\p{N}])`;
/** A marker or a dictionary annotation: not text. */
const NON_TEXT = /<mstrans:dictionary translation="[^"<>]*">|<\/mstrans:dictionary>|\[(?:\/?[fh]\d+|o\d+\/|br\/)\]/gu;
const ANNOTATION = /<mstrans:dictionary translation="[^"<>]*">([^<>]*)<\/mstrans:dictionary>/gu;

export const withoutAnnotations = (text: string): string => text.replace(ANNOTATION, '$1').replace(/<\/?mstrans:dictionary[^<>]*>/gu, '');

export class TermList {
  private terms: Term[];
  private finder: RegExp | null;
  /** Finds sources with their grammatical endings. */
  private looseFinder: RegExp | null;
  private sources = new Map<string, RegExp>();

  constructor(terms: readonly Term[]) {
    this.terms = terms.filter((term) => term.source.trim() && term.target.trim());
    const sources = [...new Set(this.terms.map(({ source }) => source))].sort((a, b) => b.length - a.length);
    this.finder = sources.length ? new RegExp(sources.map(word).join('|'), 'giu') : null;
    this.looseFinder = sources.length ? new RegExp(sources.map((source) => inflectedWord(source, false)).join('|'), 'giu') : null;
    for (const source of sources) this.sources.set(source.toLowerCase(), new RegExp(`^${inflected(source, false)}$`, 'iu'));
  }

  get size(): number { return this.terms.length; }

  private lookup(source: string): Term[] {
    return this.terms.filter((term) => term.source.toLowerCase() === source.toLowerCase());
  }

  /** Terms whose source stands in the text, also with grammatical endings. */
  present(text: string): Term[] {
    if (!this.looseFinder) return [];
    const found = [...new Set((text.replace(NON_TEXT, ' ').match(this.looseFinder) ?? []).map((match) => match.toLowerCase()))];
    return this.terms.filter((term) => found.some((match) => this.sources.get(term.source.toLowerCase())!.test(match)));
  }

  /** The text with the prescribed words marked for the provider's dictionary. */
  annotate(text: string): string {
    if (!this.finder) return text;
    const sendable = new Map(this.terms.filter((term) => !term.checkOnly && term.target.length <= MAX_LENGTH && !/["<>]/.test(term.target) && term.source.length <= MAX_LENGTH && !/[<>]/.test(term.source)).map((term) => [term.source.toLowerCase(), term]));
    // Markers are kept apart so that words are only found in text.
    return text.split(/(\[(?:\/?[fh]\d+|o\d+\/|br\/)\])/u).map((part, index) => (index % 2 ? part : part.replace(this.finder!, (match) => {
      const term = sendable.get(match.toLowerCase());
      return term ? `<mstrans:dictionary translation="${term.target}">${match}</mstrans:dictionary>` : match;
    }))).join('');
  }

  /** Prescribed words of the source that the translation does not contain. */
  missing(source: string, translated: string): Term[] {
    const have = translated.replace(NON_TEXT, ' ');
    return this.present(source).filter((term) => !new RegExp(inflectedWord(term.target, true), 'iu').test(have));
  }

  /** The translation with known wrong words of present terms replaced by the prescribed ones. */
  correct(source: string, translated: string): string {
    let text = translated;
    for (const term of this.present(source)) {
      for (const wrong of term.wrong ?? []) {
        if (wrong.trim()) text = text.replace(new RegExp(word(wrong), 'giu'), term.target);
      }
    }
    return text;
  }
}
