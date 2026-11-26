/**
 * Gets a safe translation for each segment, with less context on every step: as a whole, once more
 * as a whole, then the text between the markers on its own. What still fails keeps its source text.
 */
import type { Reply } from './backend.js';
import { TranslationBlockedError } from './errors.js';
import { cleanReply, judge, type Rejection } from './judge.js';
import type { FlagCode } from './types.js';

export interface Recovered {
  text: string;
  /** `remembered` and `edited` were written or approved by a person. */
  method: 'direct' | 'retry' | 'pieces' | 'source' | 'remembered' | 'edited';
  flags: FlagCode[];
  /** Why the last whole reply was rejected, if it was. */
  reason: Rejection | null;
}

export interface RecoverOptions {
  to?: string;
  /** Asking for the same text again would get the same reply. */
  deterministic?: boolean;
  /** Called as soon as a whole reply is accepted, before anything else is asked. `sentences`: as in `Reply`, if they still fit. */
  onAccepted?: (segment: string, text: string, sentences: Reply['sentences']) => Promise<void>;
}

type Ask = (texts: string[]) => Promise<Array<string | Reply>>;

const MARKERS = /(\[(?:\/?[fh]\d+|o\d+\/|br\/)\]|\t)/;

async function askAll(ask: Ask, texts: string[]): Promise<Reply[]> {
  const replies = await ask(texts);
  // Replies are matched by position: a wrong count would shift text into neighbouring paragraphs.
  if (!Array.isArray(replies) || replies.length !== texts.length) throw new TranslationBlockedError('Provider returned an incomplete translation');
  return replies.map((reply) => (typeof reply === 'string' ? { text: reply, sentences: null } : reply));
}

export async function translateSegments(segments: string[], ask: Ask, options: RecoverOptions = {}): Promise<Recovered[]> {
  const results: Recovered[] = segments.map((text) => ({ text, method: 'source', flags: [], reason: null }));

  let open = segments.map((_, index) => index);
  for (const method of options.deterministic ? ['direct' as const] : ['direct', 'retry'] as const) {
    if (!open.length) return results;
    const replies = await askAll(ask, open.map((index) => segments[index]));
    const rejected: number[] = [];
    for (const [position, index] of open.entries()) {
      const verdict = judge(segments[index], replies[position].text, options);
      if (verdict.accepted) {
        results[index] = { text: verdict.text, method, flags: verdict.flags, reason: results[index].reason };
        await options.onAccepted?.(segments[index], verdict.text, verdict.text === replies[position].text ? replies[position].sentences : null);
      } else {
        results[index].reason = verdict.reason;
        rejected.push(index);
      }
    }
    open = rejected;
  }

  // Even parts are text, odd ones markers. Plain text has no pieces smaller than itself.
  const split = open.map((index) => ({ index, parts: segments[index].split(MARKERS) })).filter(({ parts }) => parts.length > 1);
  const wanted = split.flatMap(({ parts }) => parts.filter((part, i) => i % 2 === 0 && /\p{L}/u.test(part)).map((part) => part.trim()));
  const replies = wanted.length ? await askAll(ask, wanted) : [];
  let next = 0;
  for (const { index, parts } of split) {
    let usable = true;
    const text = parts.map((part, i) => {
      if (i % 2 || !/\p{L}/u.test(part)) return part;
      const reply = cleanReply(replies[next++]?.text ?? '').trim();
      if (!reply || reply.includes('\t') || !judge(part.trim(), reply, options).accepted) usable = false;
      return part.match(/^\s*/)![0] + reply + part.match(/\s*$/)![0];
    }).join('');
    const verdict = judge(segments[index], text, options);
    if (usable && verdict.accepted) results[index] = { text: verdict.text, method: 'pieces', flags: verdict.flags, reason: results[index].reason };
  }
  return results;
}
