/**
 * A paragraph of any kind of document as text with markers: `[f1]…[/f1]` formatting, `[h1]…[/h1]`
 * links and similar areas, `[o1/]` objects, `[br/]` line breaks, and tabs. Each format writes it and
 * reads it back; everything between is the same for all of them.
 *
 * What the markers stand for is in the style map, by id. The entries belong to the format, but:
 * - an object's entry has `kind` (`anchor`: it has no place in the line) and, if it stands for text
 *   that merely looks like a marker, that text as `literal`;
 * - `BREAKS_KEY` holds an entry for each `[br/]`, in order, with `boundary` when the text on either
 *   side is translated on its own.
 */
import { PLAIN } from './base-format.js';
import type { Mark } from './types.js';

export const BREAKS_KEY = '__breaks';

export interface CanonicalText { text: string; styleMap: Map<string, any> }

const SHOWN = /\[(?:\/?[fh]\d+|(o\d+)\/|br\/)\]/g;

/** The text as a reader sees it; `shown` says what an object shows. */
export function readable(canonical: string, shown: (id: string) => string): string {
  return canonical.replace(SHOWN, (marker, object?: string) => (marker === '[br/]' ? '\n' : object ? shown(object) : ''));
}

/** What the markers in the texts stand for; `describe` knows those of the format. */
export function marksIn(texts: string[], describe: (id: string) => Mark | null): Record<string, Mark> {
  const marks: Record<string, Mark> = {};
  for (const [, id] of texts.join('').matchAll(/\[([fho]\d+)\/?\]/g)) {
    const mark: Mark | null = id === PLAIN ? { kind: 'format' } : describe(id);
    if (mark) marks[id] = mark;
  }
  return marks;
}
