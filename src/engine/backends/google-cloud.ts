import type { Reply, TranslationBackend } from '../backend.js';
import { RateLimiter } from '../rate-limit.js';
import { InMemoryQuotaStore, QuotaLedger } from '../quota.js';
import type { QuotaStore } from '../types.js';
import { translatePacked } from './batching.js';
import { providerRequest } from './request.js';
import { normalizeTranslation } from '../tags.js';
import { fromMarkup, sendByMode, toMarkup } from './markup.js';
export const GOOGLE_CLOUD_MONTHLY_CHAR_LIMIT = 500_000;
export interface GoogleOptions {
  /** Characters a month that may be used; null for no limit but the bill. */
  limit?: number | null;
  /** What the account is called when its characters are used up. */
  label?: string;
}

export class GoogleCloudTranslationBackend implements TranslationBackend {
  name = 'google-cloud';
  private rateLimiter = new RateLimiter({ tokensPerSecond: 50 });
  private ledger: QuotaLedger;
  constructor(private apiKey = process.env.GOOGLE_CLOUD_API_KEY || '', quota: QuotaStore = new InMemoryQuotaStore(), options: GoogleOptions = {}) {
    const limit = options.limit === undefined ? GOOGLE_CLOUD_MONTHLY_CHAR_LIMIT : options.limit ?? Number.MAX_SAFE_INTEGER;
    this.ledger = new QuotaLedger(this.name, limit, quota, options.label);
  }
  /** Characters left this month; none without a key. */
  async remaining(): Promise<number> { return this.apiKey ? this.ledger.remaining() : 0; }
  prepare(characters: number): Promise<void> { return this.ledger.assertAvailable(characters); }
  async translateBatch(texts: string[], from: string, to: string, signal?: AbortSignal): Promise<Array<string | Reply>> {
    await this.ledger.assertAvailable(texts.reduce((sum, t) => sum + toMarkup(t).length, 0));
    // 10K UTF-16 units keeps even JSON-escaped input comfortably below Basic's 100K byte cap.
    return translatePacked(texts, 10_000, 128, async batch => {
      if (!this.apiKey) throw new Error('GOOGLE_CLOUD_API_KEY not configured');
      // Like Microsoft, Google only keeps markers reliably when they are HTML tags.
      return sendByMode(batch, async (texts, html) => {
        const chars = texts.reduce((sum, text) => sum + text.length, 0);
        const data = await providerRequest(requestSignal => fetch('https://translation.googleapis.com/language/translate/v2', {
          method:'POST', headers:{ 'Content-Type':'application/json', 'X-Goog-Api-Key':this.apiKey },
          body:JSON.stringify({ q:texts, source:from, target:to, format:html ? 'html' : 'text' }), signal:requestSignal
        }), async () => { await this.rateLimiter.acquire(); signal?.throwIfAborted(); await this.ledger.reserve(chars); }, signal);
        return data?.data?.translations;
      }, (source, _sent, item: any) => typeof item?.translatedText === 'string' ? normalizeTranslation(source, fromMarkup(item.translatedText)) : undefined);
    }, signal);
  }
}
