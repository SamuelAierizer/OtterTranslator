import type { Reply, TranslationBackend } from '../backend.js';
import { CharacterRateLimiter, type Pacer } from '../rate-limit.js';
import { InMemoryQuotaStore, QuotaLedger } from '../quota.js';
import type { QuotaStore } from '../types.js';
import { translatePacked } from './batching.js';
import { fromMarkup, toMarkup } from './markup.js';
import { providerRequest } from './request.js';
import { normalizeTranslation } from '../tags.js';
import { withoutAnnotations, type TermList } from '../terms.js';

export const MS_MONTHLY_CHAR_LIMIT = 2_000_000;
// F0: evenly consume 2M/hour; keep every rolling minute below ~33,300 characters.
export const microsoftPacing = new CharacterRateLimiter();
const isLengths = (value: unknown, total: number): value is number[] =>
  Array.isArray(value) && value.every((length) => Number.isInteger(length) && length >= 0) && value.reduce((sum, length) => sum + length, 0) === total;

/** The answer for one text, sent as markup. Where sentences end is only believed if it adds up. */
function replyFrom(source: string, sent: string, translation: any): string | Reply | undefined {
  if (typeof translation?.text !== 'string') return undefined;
  const decoded = fromMarkup(translation.text);
  const text = normalizeTranslation(source, decoded);
  const { srcSentLen: from, transSentLen: to } = translation.sentLen ?? {};
  if (text !== decoded || sent.length !== source.length || decoded.length !== translation.text.length
    || !isLengths(from, source.length) || !isLengths(to, text.length) || from.length !== to.length) return text;
  return { text, sentences: from.map((length, i): [number, number] => [length, to[i]]) };
}

export interface MicrosoftOptions {
  /** Of the key; `global` for keys without one. */
  region?: string;
  /** Characters a month; null for no limit. */
  limit?: number | null;
  label?: string;
}

export class MicrosoftTranslatorBackend implements TranslationBackend {
  name = 'microsoft-translator';
  /** What was translated when there was no choice is filed under this name. */
  memory = 'composite';
  deterministic = true;
  private ledger: QuotaLedger;
  private terms: TermList | null = null;
  private region: string;
  constructor(private apiKey = process.env.MS_TRANSLATOR_KEY || '', quota: QuotaStore = new InMemoryQuotaStore(), private pacer: Pacer = microsoftPacing, options: MicrosoftOptions = {}) {
    const limit = options.limit === undefined ? MS_MONTHLY_CHAR_LIMIT : options.limit ?? Number.MAX_SAFE_INTEGER;
    this.ledger = new QuotaLedger(this.name, limit, quota, options.label);
    this.region = options.region ?? (process.env.MS_TRANSLATOR_REGION || 'eastus');
  }
  /** Characters left this month; none without a key. */
  async remaining(): Promise<number> { return this.apiKey ? this.ledger.remaining() : 0; }
  prepare(characters: number): Promise<void> { return this.ledger.assertAvailable(characters); }
  /** Terms are marked in the text ("dynamic dictionary"), unless the setting says not to. */
  useTerms(terms: TermList): void { this.terms = process.env.MS_TRANSLATOR_DICTIONARY?.trim() === 'off' ? null : terms; }
  cost(text: string): number { return toMarkup(this.terms?.annotate(text) ?? text).length; }
  async translateBatch(plain: string[], from: string, to: string, signal?: AbortSignal): Promise<Array<string | Reply>> {
    const texts = plain.map((text) => this.terms?.annotate(text) ?? text);
    await this.ledger.assertAvailable(texts.reduce((sum, t) => sum + toMarkup(t).length, 0));
    const replies = await translatePacked(texts, 30_000, 1000, async batch => {
      if (!this.apiKey) throw new Error('MS_TRANSLATOR_KEY not configured');
      // Markers only survive HTML mode, but sentence lengths only come back in plain mode.
      const sent = batch.map(toMarkup);
      const html = batch.map((text, i) => sent[i] !== text);
      const result: Array<string | Reply | undefined> = new Array(batch.length);
      for (const mode of [false, true]) {
        const indexes = batch.flatMap((_, i) => (html[i] === mode ? [i] : []));
        if (!indexes.length) continue;
        const replies = await this.request(indexes.map((i) => sent[i]), from, to, mode, signal);
        if (!Array.isArray(replies) || replies.length !== indexes.length) return [];
        indexes.forEach((index, n) => { result[index] = replyFrom(batch[index], sent[index], replies[n]?.translations?.[0]); });
      }
      return result;
    }, signal);
    return replies.map((reply, i) => (texts[i] === plain[i] ? reply : withoutAnnotations(typeof reply === 'string' ? reply : reply.text)));
  }

  private async request(texts: string[], from: string, to: string, html: boolean, signal?: AbortSignal): Promise<any> {
    const url = new URL('https://api.cognitive.microsofttranslator.com/translate');
    url.searchParams.set('api-version', '3.0'); url.searchParams.set('from', from); url.searchParams.set('to', to);
    url.searchParams.set('includeSentenceLength', 'true');
    if (html) url.searchParams.set('textType', 'html');
    const chars = texts.reduce((sum, text) => sum + text.length, 0);
    return providerRequest(requestSignal => fetch(url.toString(), {
      method: 'POST',
      headers: { 'Ocp-Apim-Subscription-Key': this.apiKey, ...(this.region === 'global' ? {} : { 'Ocp-Apim-Subscription-Region': this.region }), 'Content-Type': 'application/json' },
      body: JSON.stringify(texts.map(text => ({ text }))), signal: requestSignal
    }), async () => { await this.pacer.acquire(chars, signal); signal?.throwIfAborted(); await this.ledger.reserve(chars); }, signal);
  }
}
