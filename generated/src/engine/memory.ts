import { createHash } from 'node:crypto';

/**
 * Key of a stored translation. The length prefix keeps neighbouring fields from running together.
 * `wording` is what the translator was told about this text, if anything.
 */
export function memoryKey(provider: string, from: string, to: string, text: string, wording: string[] = []): string {
  return createHash('sha256').update([provider, from, to, text, ...wording].map((part) => `${part.length}:${part}`).join('')).digest('hex');
}
