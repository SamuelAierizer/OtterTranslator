import type { Reply } from '../backend.js';
import { TranslationBlockedError } from '../errors.js';

/** Split only between complete internal tags, prescribed words or Unicode code points. */
export function splitTaggedText(text: string, limit: number): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const token of text.match(/<mstrans:dictionary translation="[^"<>]{1,400}">[^<>]{1,400}<\/mstrans:dictionary>|\[(?:\/?[fh]\d+|o\d+\/|br\/)\]|[^]/gu) ?? []) {
    if (token.length > limit) throw new TranslationBlockedError('Formatting token exceeds request limit');
    if (current.length + token.length > limit) { chunks.push(current); current = ''; }
    current += token;
  }
  if (current) chunks.push(current);
  return chunks;
}

const MAX_TRIES_PER_TEXT = 3;

const textOf = (reply: string | Reply | undefined): string => (typeof reply === 'string' ? reply : reply?.text ?? '');

/**
 * Translate texts in as few requests as the limits allow. Results line up with `texts`. A text the
 * provider leaves empty is asked again on its own; if it stays empty its result is '' and the
 * others are kept. Answers that cannot be matched to their texts are an error.
 */
export async function translatePacked(
  texts: string[], limit: number, maxItems: number,
  request: (texts: string[]) => Promise<Array<string | Reply | undefined>>, signal?: AbortSignal
): Promise<Array<string | Reply>> {
  const results = texts.map(() => '');
  // Only as long as the translation of a whole text is used exactly as it came.
  const sentences = new Map<number, Reply>();
  const failed = new Set<number>();
  let batch: Array<{ text: string; index: number }> = [];
  let size = 0;

  const ask = async (asked: string[]): Promise<Array<string | Reply | undefined>> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      signal?.throwIfAborted();
      const translated = await request(asked);
      if (Array.isArray(translated) && translated.length === asked.length) return translated;
    }
    throw new TranslationBlockedError('Provider returned an incomplete translation');
  };
  const flush = async (): Promise<void> => {
    if (!batch.length) return;
    const translated = await ask(batch.map(item => item.text));
    for (const [i, item] of batch.entries()) {
      let answer = translated[i];
      for (let tries = 1; !textOf(answer).trim() && tries < MAX_TRIES_PER_TEXT; tries++) [answer] = await ask([item.text]);
      const reply = textOf(answer).trim();
      if (!reply) { failed.add(item.index); continue; }
      if (answer && typeof answer !== 'string') sentences.set(item.index, answer);
      // Keep chunk-edge whitespace so splitting cannot join neighbouring words.
      results[item.index] += (item.text.match(/^\s*/)?.[0] ?? '') + reply + (item.text.match(/\s*$/)?.[0] ?? '');
    }
    batch = []; size = 0;
  };
  for (let index = 0; index < texts.length; index++) {
    if (!texts[index].trim()) { results[index] = texts[index]; continue; }
    for (const text of splitTaggedText(texts[index], limit)) {
      if (size + text.length > limit || batch.length >= maxItems) await flush();
      batch.push({ text, index }); size += text.length;
    }
  }
  await flush();
  // A long text is split; one missing part makes the whole unusable.
  for (const index of failed) results[index] = '';
  return results.map((text, index) => {
    const reply = sentences.get(index);
    return reply?.sentences && reply.text === text ? reply : text;
  });
}
