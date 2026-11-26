/**
 * The translation services there are. Another one is a backend and an entry here; the server, the
 * usage page and people's own keys follow from it.
 */
import type { TranslationBackend } from '../backend.js';
import type { Pacer } from '../rate-limit.js';
import type { QuotaStore } from '../types.js';
import { GOOGLE_CLOUD_MONTHLY_CHAR_LIMIT, GoogleCloudTranslationBackend } from './google-cloud.js';
import { MicrosoftTranslatorBackend, MS_MONTHLY_CHAR_LIMIT } from './ms-translator.js';

export interface Plan {
  id: 'free' | 'paid';
  name: string;
  /** Characters a month; null when there is no end to them but the bill. */
  characters: number | null;
  /** Characters in any minute, for providers that count them. */
  perMinute: number | null;
}

export interface Credentials {
  key: string;
  region: string | null;
  /** Characters a month that may be used. */
  limit: number | null;
}

export interface Provider {
  id: string;
  name: string;
  /** The setting that holds the server's own key. */
  setting: string;
  /** Whether a key belongs to a region. */
  region: boolean;
  plans: Plan[];
  /** `label` is what the account is called when its characters are used up. */
  create(credentials: Credentials, options: { quota?: QuotaStore; pacer?: Pacer; label?: string }): TranslationBackend;
}

export const PROVIDERS: Provider[] = [
  {
    id: 'microsoft-translator', name: 'Microsoft Translator', setting: 'MS_TRANSLATOR_KEY', region: true,
    plans: [
      { id: 'free', name: 'Free (F0)', characters: MS_MONTHLY_CHAR_LIMIT, perMinute: 33_000 },
      { id: 'paid', name: 'Pay as you go (S1 and larger)', characters: null, perMinute: 600_000 },
    ],
    create: ({ key, region, limit }, { quota, pacer, label }) => new MicrosoftTranslatorBackend(key, quota, pacer, { region: region ?? undefined, limit, label }),
  },
  {
    id: 'google-cloud', name: 'Google Cloud Translation', setting: 'GOOGLE_CLOUD_API_KEY', region: false,
    plans: [
      { id: 'free', name: 'Stay within the free 500,000 characters', characters: GOOGLE_CLOUD_MONTHLY_CHAR_LIMIT, perMinute: null },
      { id: 'paid', name: 'Pay as you go', characters: null, perMinute: null },
    ],
    create: ({ key, limit }, { quota, label }) => new GoogleCloudTranslationBackend(key, quota, { limit, label }),
  },
];

export const providerById = (id: string): Provider | undefined => PROVIDERS.find((provider) => provider.id === id);
