/** Gets a translation for every text: what is known is used, the rest is asked, several requests at a time. */
import type { Reply, TranslationBackend } from './backend.js';
import { judge } from './judge.js';
import { translateSegments, type Recovered } from './recover.js';
import { Known, type Plan, type Source } from './reuse/known.js';
import { neutralSentence } from './sentences.js';
import type { TermList } from './terms.js';
import type { Savings, TranslateOptions } from './types.js';

/**
 * The most characters handed to a backend at once. Small enough that several fill a minute of the
 * paced provider's allowance, and that a failed request costs little.
 */
const MAX_BATCH_CHARACTERS = 5_000;
const MIN_BATCH_CHARACTERS = 3_000;
/** Batches a long document is cut into at least, so that progress keeps moving. */
const MIN_BATCHES = 15;
const REQUESTS_AT_ONCE = 4;
/** How often texts wait for what others teach. */
const MAX_ROUNDS = 4;

export const noSavings = (): Savings => ({ repeats: 0, memory: 0, sentences: 0, numbers: 0, remembered: 0, shared: 0 });

/** Groups texts in order without splitting any. */
function inBatches(texts: string[]): string[][] {
  const total = texts.reduce((sum, text) => sum + text.length, 0);
  const limit = Math.min(MAX_BATCH_CHARACTERS, Math.max(MIN_BATCH_CHARACTERS, total / MIN_BATCHES));
  const batches: string[][] = [];
  let size = Infinity;
  for (const text of texts) {
    if (size + text.length > limit) { batches.push([]); size = 0; }
    batches.at(-1)!.push(text);
    size += text.length;
  }
  return batches;
}

/** Works on several items at once. After an error nothing new is begun, and nothing is left running. */
async function atOnce<T>(items: T[], work: (item: T, signal: AbortSignal) => Promise<void>, signal?: AbortSignal): Promise<void> {
  const controller = new AbortController();
  const both = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const failures: unknown[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(REQUESTS_AT_ONCE, items.length) }, async () => {
    while (next < items.length && !failures.length) {
      try { await work(items[next++], both); } catch (error) { failures.push(error); controller.abort(); }
    }
  }));
  if (failures.length) throw failures[0];
}

/** Replaces known wrong words. What would no longer fit the document is left as it was. */
export function withTerms(source: string, result: Recovered, terms: TermList, opts: { to: string }): Recovered {
  if (result.method === 'source' || result.method === 'remembered') return result;
  const corrected = terms.correct(source, result.text);
  const verdict = corrected === result.text ? null : judge(source, corrected, opts);
  return verdict?.accepted ? { ...result, text: verdict.text, flags: verdict.flags } : result;
}

const size = (texts: Iterable<string>): number => [...texts].reduce((sum, text) => sum + text.length, 0);

class Translation {
  readonly saved = noSavings();
  sent = 0;
  private known: Known;
  /** Texts that could not be put together from parts. */
  private whole = new Set<string>();
  private total = 0;
  /** What texts that were asked should have taught. */
  private taught = new Set<string>();

  constructor(private backend: TranslationBackend, private terms: TermList, private opts: TranslateOptions, private results: Map<string, Recovered>, private onResults: () => void) {
    this.known = new Known({
      provider: backend.memory ?? backend.name, from: opts.from, to: opts.to, terms, memory: opts.memory, shared: opts.shared, exact: process.env.REUSE?.trim() === 'exact',
    });
  }

  private cost(text: string): number { return this.backend.cost?.(text) ?? text.length; }
  private costs(texts: string[]): number { return texts.reduce((sum, text) => sum + this.cost(text), 0); }

  private finish(text: string, translation: string, method: Recovered['method'] = 'direct'): void {
    const flags = method === 'remembered' ? [] : judge(text, translation, this.opts).flags;
    this.results.set(text, withTerms(text, { text: translation, method, flags, reason: null }, this.terms, this.opts));
  }

  async run(texts: string[]): Promise<void> {
    const distinct = new Set(texts);
    this.saved.repeats = size(texts) - size(distinct);
    let missing = await this.recall([...distinct]);
    if (this.results.size) this.onResults();
    this.total = this.costs(missing);
    for (let round = 1; missing.length; round++) missing = await this.round(missing, round);
  }

  /** Uses what a person approved and what was translated exactly like this. Returns the rest. */
  private async recall(texts: string[]): Promise<string[]> {
    const missing: string[] = [];
    for (const text of texts) {
      const sentence = neutralSentence(text);
      const approved = await this.opts.sentences?.get(sentence.text);
      // Judged like any other: the formatting of this sentence may be another than it was then.
      const fitting = approved === undefined ? null : judge(text, sentence.fromNeutral(approved), this.opts);
      const stored = fitting?.accepted ? null : await this.known.text(text);
      if (fitting?.accepted) { this.finish(text, fitting.text, 'remembered'); this.saved.remembered += text.length; }
      else if (stored !== null) { this.finish(text, stored); this.saved.memory += text.length; }
      else missing.push(text);
    }
    return missing;
  }

  /** Asks for what nothing else will teach. Returns the texts for the next round. */
  private async round(texts: string[], round: number): Promise<string[]> {
    const plans: Plan[] = [];
    const later: string[] = [];
    const expected = new Set<string>();
    let needed = 0;
    for (const text of texts) {
      const plan = this.whole.has(text) ? this.known.whole(text) : await this.known.find(text);
      if ('found' in plan) {
        this.finish(text, plan.found);
        this.saved[plan.source satisfies Source] += text.length;
        continue;
      }
      const learnable = this.whole.has(text) || round >= MAX_ROUNDS ? 0 : plan.learnable(expected);
      if (learnable) { later.push(text); needed += this.cost(text) - learnable; continue; }
      plans.push(plan);
      // What should be known by now and is not, nobody will teach.
      for (const key of plan.teaches) if (!this.taught.has(key)) { this.taught.add(key); expected.add(key); }
      needed += this.costs(asked(plan));
    }
    if (needed) await this.backend.prepare?.(needed);
    const failed = await this.ask(plans, size(later));
    return [...later, ...failed];
  }

  /** Asks for the open parts of the texts. Returns texts whose parts did not fit together. */
  private async ask(plans: Plan[], later: number): Promise<string[]> {
    const answers = new Map<string, Recovered>();
    const failed: string[] = [];
    let open = plans;
    await atOnce(inBatches([...new Set(plans.flatMap(asked))]), async (batch, signal) => {
      const recovered = await translateSegments(batch, (part) => this.request(part, signal), {
        to: this.opts.to, deterministic: this.backend.deterministic,
        onAccepted: (segment, text, sentences) => this.known.learn(segment, text, sentences),
      });
      batch.forEach((text, i) => answers.set(text, recovered[i]));
      const isReady = (plan: Plan): boolean => asked(plan).every((part) => answers.has(part));
      const ready = open.filter(isReady);
      open = open.filter((plan) => !isReady(plan));
      for (const plan of ready) if (!await this.complete(plan, answers)) { failed.push(plan.text); this.whole.add(plan.text); }
      this.onResults();
      const left = this.costs([...open.map((plan) => plan.text), ...failed]) + later;
      this.opts.onStage?.('translating', 5 + Math.round(65 * Math.max(0, 1 - left / this.total)));
    }, this.opts.signal);
    return failed;
  }

  private async complete(plan: Plan, answers: Map<string, Recovered>): Promise<boolean> {
    const parts = asked(plan);
    if (parts[0] === plan.text) {
      this.results.set(plan.text, withTerms(plan.text, answers.get(plan.text)!, this.terms, this.opts));
      return true;
    }
    const usable = new Map(parts.flatMap((part) => (answers.get(part)!.method === 'source' ? [] : [[part, answers.get(part)!.text]])));
    const translation = this.known.assemble(plan, usable);
    if (translation === null) return false;
    this.finish(plan.text, translation);
    this.saved.sentences += plan.text.length - size(parts);
    await this.known.keep(plan.text, translation);
    return true;
  }

  private async request(texts: string[], signal: AbortSignal): Promise<Array<string | Reply>> {
    if (signal.aborted) throw new Error('Translation aborted');
    this.sent += this.costs(texts);
    return this.backend.translateBatch(texts, this.opts.from, this.opts.to, signal);
  }
}

const asked = (plan: Plan): string[] => plan.parts.flatMap((part) => part.ask ?? []);

/** Translates every distinct text once. `onResults` is called whenever there are more. */
export async function translateAll(texts: string[], backend: TranslationBackend, terms: TermList, opts: TranslateOptions, results: Map<string, Recovered>, onResults: () => void):
Promise<{ sent: number; saved: Savings }> {
  const translation = new Translation(backend, terms, opts, results, onResults);
  await translation.run(texts);
  return translation;
}
