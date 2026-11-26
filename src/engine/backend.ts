import type { TermList } from './terms.js';

/** A translation and where its sentences end, for providers that tell. */
export interface Reply {
  text: string;
  /** Lengths of each sentence in the text that was sent and in the translation, with the space after it. */
  sentences: Array<[source: number, target: number]> | null;
}

/**
 * Contract every translation backend (Google, Ollama, etc.) must implement.
 */
export interface TranslationBackend {
  name: string;
  /** Under which name translations are kept for reuse, if not its own. */
  memory?: string;
  /** Translates the same text the same way every time, so asking again is no use. */
  deterministic?: boolean;
  /** Called before a document, and again before parts of it, with the characters needed. Throws `QuotaExhaustedError` if they cannot fit. */
  prepare?(characters: number): Promise<void>;
  /** Prescribes wording for everything translated from now on, if the provider can be told. */
  useTerms?(terms: TermList): void;
  /** Characters a text costs, when that is not its length. */
  cost?(text: string): number;
  /** May be called several times at once. */
  translateBatch(texts: string[], from: string, to: string, signal?: AbortSignal): Promise<Array<string | Reply>>;
}
