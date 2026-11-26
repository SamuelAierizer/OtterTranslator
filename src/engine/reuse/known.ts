/**
 * What is already translated, and how a text can be put together from it: as a whole, with other
 * numbers, or sentence by sentence.
 */
import { judge } from '../judge.js';
import { memoryKey } from '../memory.js';
import { neutralSentence } from '../sentences.js';
import type { TermList } from '../terms.js';
import type { SharedPhrases, TranslationMemory } from '../types.js';
import { applyNumbers, numberTemplate } from './numbers.js';
import { splitSentences, type Sentence } from './split.js';

/** Shorter sentences depend too much on what stands around them. */
const STANDS_ALONE = 20;
const WORDS_ALONE = 3;
const MARKER = /\[(?:\/?[fh]\d+|o\d+\/|br\/)\]/g;
const SPACELESS = /^(?:zh|ja|th)\b/i;

function standsAlone(sentence: string): boolean {
  const text = sentence.replace(MARKER, '').trim();
  // Where words are not separated, a character is about half a word.
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(text)) return text.length >= STANDS_ALONE / 2;
  return text.length >= STANDS_ALONE && (text.match(/\p{L}+/gu) ?? []).length >= WORDS_ALONE;
}

export type Source = 'memory' | 'sentences' | 'numbers' | 'shared';

/** A text that has to be asked, if only in part. */
export interface Plan {
  text: string;
  /** What is known or asked, in order, with what stands between. */
  parts: Array<{ ask: string; known?: undefined; after: string } | { known: string; ask?: undefined; after: string }>;
  /** Under which keys others will find what this asks. */
  teaches: string[];
  /** How much of it others that are asked anyway would make known. */
  learnable(keys: Set<string>): number;
}

export interface KnownOptions {
  /** Translations by different translators are kept apart. */
  provider: string;
  from: string;
  to: string;
  terms: TermList;
  memory?: TranslationMemory;
  shared?: SharedPhrases;
  /** Only whole texts that are exactly the same. */
  exact?: boolean;
}

export class Known {
  /** What this document taught. */
  private own = new Map<string, string>();

  constructor(private options: KnownOptions) {}

  private key(kind: 'text' | 'sentence' | 'numbers', text: string, words = text): string {
    const { provider, from, to, terms } = this.options;
    return memoryKey(provider, from, to, kind === 'text' ? text : `${kind}\0${text}`, terms.present(words).flatMap((term) => [term.source, term.target]));
  }
  private sentenceKey(sentence: string): string { return this.key('sentence', neutralSentence(sentence).text, sentence); }
  private numbersKey(text: string): string | null {
    const template = numberTemplate(neutralSentence(text).text, this.options.from, this.options.to);
    return template && this.key('numbers', template.key, text);
  }

  private async read(key: string): Promise<string | undefined> { return this.own.get(key) ?? this.options.memory?.get(key); }
  private async write(key: string, value: string): Promise<void> {
    this.own.set(key, value);
    await this.options.memory?.set(key, value);
  }
  /** Prescribed wording is a person's own. */
  private shared(text: string): SharedPhrases | undefined { return this.options.terms.present(text).length ? undefined : this.options.shared; }
  private fits(source: string, target: string): string | null {
    const verdict = judge(source, target, this.options);
    return verdict.accepted ? verdict.text : null;
  }

  /** The translation of a text exactly like this. */
  async text(text: string): Promise<string | null> {
    const stored = await this.options.memory?.get(this.key('text', text));
    // Judged again: the rules may have become stricter since it was stored.
    return stored === undefined ? null : this.fits(text, stored);
  }

  /** The translation of the same text with other numbers. */
  private async withNumbers(text: string): Promise<string | null> {
    const neutral = neutralSentence(text);
    const template = numberTemplate(neutral.text, this.options.from, this.options.to);
    const stored = template && await this.read(this.key('numbers', template.key, text));
    if (!stored) return null;
    const found = applyNumbers(JSON.parse(stored) as { numbers: string[]; text: string }, template.numbers);
    return found === null ? null : this.fits(text, neutral.fromNeutral(found));
  }

  private async sentence(sentence: string): Promise<string | null> {
    if (!standsAlone(sentence)) return null;
    const stored = await this.read(this.sentenceKey(sentence));
    const found = stored === undefined ? null : this.fits(sentence, neutralSentence(sentence).fromNeutral(stored));
    return found ?? this.withNumbers(sentence);
  }

  /** A text that is not known as it is: its translation put together, or what to ask. */
  async find(text: string): Promise<{ found: string; source: Source } | Plan> {
    if (this.options.exact) return this.plan(text, [{ text, after: '' }], [null]);
    const other = await this.withNumbers(text);
    if (other !== null) return { found: other, source: 'numbers' };
    const sentences = splitSentences(text);
    const known: Array<string | null> = [];
    for (const sentence of sentences) known.push(await this.sentence(sentence.text));
    // What is asked has to stand alone, too; otherwise a neighbour goes along.
    for (let short = tooShort(sentences, known); short; short = tooShort(sentences, known)) known[short.start > 0 ? short.start - 1 : short.end] = null;
    const plan = this.plan(text, sentences, known);
    if (plan.parts.every((part) => part.known !== undefined)) {
      const found = this.assemble(plan, new Map());
      if (found !== null) return { found, source: 'sentences' };
      return this.whole(text);
    }
    const shared = sentences.length === 1 ? await this.shared(text)?.get(text) : undefined;
    const fitting = shared === undefined ? null : this.fits(text, shared);
    return fitting === null ? plan : { found: fitting, source: 'shared' };
  }

  /** Asks for a text as it is. */
  whole(text: string): Plan { return this.plan(text, splitSentences(text), splitSentences(text).map(() => null)); }

  private plan(text: string, sentences: Sentence[], known: Array<string | null>): Plan {
    const parts: Plan['parts'] = [];
    sentences.forEach((sentence, i) => {
      const before = parts.at(-1);
      const translated = known[i];
      if (translated !== null) parts.push({ known: translated, after: sentence.after });
      else if (before?.ask !== undefined) parts[parts.length - 1] = { ask: before.ask + before.after + sentence.text, after: sentence.after };
      else parts.push({ ask: sentence.text, after: sentence.after });
    });
    const open = sentences.filter((sentence, i) => known[i] === null && standsAlone(sentence.text))
      .map((sentence) => ({ length: sentence.text.length, keys: [this.sentenceKey(sentence.text), this.numbersKey(sentence.text)] }));
    const whole = this.options.exact ? null : this.numbersKey(text);
    return {
      text, parts,
      teaches: [...open.flatMap(({ keys }) => keys), whole].filter((key): key is string => key !== null),
      learnable: (keys) => (this.options.exact ? 0 : whole && keys.has(whole) ? text.length
        : open.filter((sentence) => sentence.keys.some((key) => key && keys.has(key))).reduce((sum, { length }) => sum + length, 0)),
    };
  }

  /** The translation of a planned text, or null when the pieces do not make one that fits. */
  assemble(plan: Plan, answers: Map<string, string>): string | null {
    const { from, to } = this.options;
    const between = (after: string): string => (SPACELESS.test(to) ? after.replace(/[ \u00a0]/g, '') : after || (SPACELESS.test(from) ? ' ' : ''));
    let text = '';
    for (const [i, part] of plan.parts.entries()) {
      const translated = part.known ?? answers.get(part.ask!);
      if (translated === undefined) return null;
      text += translated + (i < plan.parts.length - 1 ? between(part.after) : '');
    }
    return this.fits(plan.text, text);
  }

  /** Keeps a translation that was put together: its parts are not all known on their own. */
  async keep(text: string, translation: string): Promise<void> { await this.options.memory?.set(this.key('text', text), translation); }

  /** Keeps a translation, and its sentences where it is certain which is which. */
  async learn(text: string, translation: string, sentences: Array<[number, number]> | null): Promise<void> {
    await this.keep(text, translation);
    if (this.options.exact) return;
    const split = splitSentences(text);
    for (const [source, target] of [[text, translation], ...(split.length > 1 ? pairs(split, translation, sentences) : [])]) {
      // What a person should look at is not spread.
      const verdict = judge(source, target, this.options);
      if (!verdict.accepted || verdict.text !== target || verdict.flags.length) continue;
      await this.learnNumbers(source, target);
      if (source === text && split.length > 1) continue;
      await this.learnSentence(source, target);
      if (source === text) await this.shared(text)?.offer(text, translation);
    }
  }

  private async learnSentence(source: string, target: string): Promise<void> {
    if (!standsAlone(source)) return;
    await this.write(this.sentenceKey(source), neutralSentence(source).toNeutral(target));
  }

  private async learnNumbers(source: string, target: string): Promise<void> {
    const neutral = neutralSentence(source);
    const template = numberTemplate(neutral.text, this.options.from, this.options.to);
    if (!template) return;
    const known = { numbers: template.numbers, text: neutral.toNeutral(target) };
    if (applyNumbers(known, template.numbers) === null) return;
    await this.write(this.key('numbers', template.key, source), JSON.stringify(known));
  }
}

/** The first sentences in a row that are not known and do not stand alone, unless they are all there is. */
function tooShort(sentences: Sentence[], known: Array<string | null>): { start: number; end: number } | null {
  for (let start = 0; start < sentences.length; start++) {
    if (known[start] !== null) continue;
    let end = start;
    while (end < sentences.length && known[end] === null) end++;
    if (end - start < sentences.length && !standsAlone(sentences.slice(start, end).map(({ text }) => text).join(' '))) return { start, end };
    start = end;
  }
  return null;
}

/** Sentences with their translations, as far as the translator cut where we do. */
function pairs(split: Sentence[], translation: string, lengths: Array<[number, number]> | null): Array<[string, string]> {
  if (!lengths) return [];
  const targetAt = new Map([[0, 0]]);
  let [source, target] = [0, 0];
  for (const [from, to] of lengths) { source += from; target += to; targetAt.set(source, target); }
  const result: Array<[string, string]> = [];
  let start = 0;
  for (const sentence of split) {
    const end = start + sentence.text.length + sentence.after.length;
    const [first, last] = [targetAt.get(start), targetAt.get(end)];
    if (first !== undefined && last !== undefined) result.push([sentence.text, translation.slice(first, last).replace(/^\s+/, '').replace(/(?:\s|\[br\/\])+$/, '')]);
    start = end;
  }
  return result;
}
