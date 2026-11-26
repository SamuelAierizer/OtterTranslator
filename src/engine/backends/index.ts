import type { Reply, TranslationBackend } from '../backend.js';
import type { QuotaStore } from '../types.js';
import type { TermList } from '../terms.js';
import { QuotaExhaustedError } from '../errors.js';
import { InMemoryQuotaStore } from '../quota.js';
import type { Pacer } from '../rate-limit.js';
import { MicrosoftTranslatorBackend } from './ms-translator.js';
import { GoogleCloudTranslationBackend } from './google-cloud.js';
import { IdentityBackend } from './identity.js';

export { IdentityBackend };

export interface CreateBackendOptions {
  msKey?: string;
  gcKey?: string;
  /** Persistence for character budgets. Defaults to in-memory, which resets on process start. */
  quota?: QuotaStore;
  /** Paces Microsoft's characters. Defaults to one that only knows this process. */
  pacer?: Pacer;
}

class CompositeBackend implements TranslationBackend {
  name = 'composite';
  deterministic = true;
  private primary: MicrosoftTranslatorBackend;
  private secondary: GoogleCloudTranslationBackend;
  private selected?: TranslationBackend;

  constructor(options: CreateBackendOptions) {
    const quota = options.quota ?? new InMemoryQuotaStore();
    this.primary = new MicrosoftTranslatorBackend(options.msKey, quota, options.pacer);
    this.secondary = new GoogleCloudTranslationBackend(options.gcKey, quota);
  }

  /** Uses the fallback from the start when only it can hold the whole document. */
  async prepare(characters: number): Promise<void> {
    // One document is not translated by two.
    if (this.selected) return this.selected.prepare?.(characters);
    try {
      await this.primary.prepare(characters);
    } catch (error) {
      if (!(error instanceof QuotaExhaustedError) || await this.secondary.remaining() < characters) throw error;
      this.selected = this.secondary;
    }
  }

  useTerms(terms: TermList): void { this.primary.useTerms(terms); }

  cost(text: string): number { return this.selected === this.secondary ? text.length : this.primary.cost(text); }

  async translateBatch(
    texts: string[],
    from: string,
    to: string,
    signal?: AbortSignal
  ): Promise<Array<string | Reply>> {
    if (this.selected) return this.selected.translateBatch(texts, from, to, signal);
    try {
      const result = await this.primary.translateBatch(texts, from, to, signal);
      this.selected = this.primary;
      return result;
    } catch (err) {
      if (err instanceof QuotaExhaustedError) {
        try {
          const result = await this.secondary.translateBatch(texts, from, to, signal);
          this.selected = this.secondary;
          return result;
        } catch (secondaryErr) {
          if (secondaryErr instanceof QuotaExhaustedError) {
            throw new QuotaExhaustedError('All translation backends exhausted');
          }
          throw secondaryErr;
        }
      }

      throw err;
    }
  }
}

export function createBackend(name?: string, options: CreateBackendOptions = {}): TranslationBackend {
  if (name === 'identity') return new IdentityBackend();

  if (name && !['composite', 'google'].includes(name)) throw new Error(`Unknown translation backend: ${name}`);

  // Every other name resolves to the quota-routed composite: the free Google web endpoint is
  // dead (see backends/google-web.ts) and there is no third provider to select between.
  return new CompositeBackend({
    ...options,
    msKey: options.msKey ?? process.env.MS_TRANSLATOR_KEY,
    gcKey: options.gcKey ?? process.env.GOOGLE_CLOUD_API_KEY,
  });
}
