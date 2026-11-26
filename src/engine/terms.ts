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
/** A marker or a dictionary annotation: not text. */
const NON_TEXT = /<mstrans:dictionary translation="[^"<>]*">|<\/mstrans:dictionary>|\[(?:\/?[fh]\d+|o\d+\/|br\/)\]/gu;
const ANNOTATION = /<mstrans:dictionary translation="[^"<>]*">([^<>]*)<\/mstrans:dictionary>/gu;

export const withoutAnnotations = (text: string): string => text.replace(ANNOTATION, '$1').replace(/<\/?mstrans:dictionary[^<>]*>/gu, '');

export class TermList {
  private terms: Term[];
  private finder: RegExp | null;

  constructor(terms: readonly Term[]) {
    this.terms = terms.filter((term) => term.source.trim() && term.target.trim());
    const sources = [...new Set(this.terms.map(({ source }) => source))].sort((a, b) => b.length - a.length);
    this.finder = sources.length ? new RegExp(sources.map(word).join('|'), 'giu') : null;
  }

  get size(): number { return this.terms.length; }

  private lookup(source: string): Term[] {
    return this.terms.filter((term) => term.source.toLowerCase() === source.toLowerCase());
  }

  /** Terms whose source stands in the text. */
  present(text: string): Term[] {
    if (!this.finder) return [];
    const found = new Set((text.replace(NON_TEXT, ' ').match(this.finder) ?? []).map((match) => match.toLowerCase()));
    return this.terms.filter((term) => found.has(term.source.toLowerCase()));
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
    const have = translated.toLowerCase();
    return this.present(source).filter((term) => !have.includes(term.target.toLowerCase()));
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
