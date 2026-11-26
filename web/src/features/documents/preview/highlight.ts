/** Finds the lines of a paragraph among the text of its page. Units: points from the page's top left. */

import type { Place } from '../model';

export interface TextPiece { text: string; x: number; /** Baseline. */ y: number; width: number; height: number }
export interface Rect { x: number; y: number; width: number; height: number }

/** Letters only: spaces, hyphenation and the leaders of tabs differ between text and page. */
const plain = (text: string): string => text.normalize('NFKC').replace(/[_.]{3,}|[\s\u00ad\u2010\u2011-]+/g, '').toLowerCase();

/** How much of the paragraph may be missing between two pieces: a field, a list number, a tab. */
const MAX_GAP = 12;
/** How far left of its start a paragraph may continue: hanging indents. */
const MAX_OUTDENT = 90;

/** "3.", "(a)", "1.2.", "•" at the start of a line. */
const LIST_NUMBER = /^\s*(?:[•▪◦‣·–-]|\(?(?:\d{1,3}|[a-z]{1,4})(?:\.\d{1,3})*[.)])\s*/i;

/** Letters that must agree for a line that otherwise differs. */
const MIN_COMMON = 9;

/** Where the paragraph goes on after a piece with this content, or null when it does not belong to it. */
function advance(wanted: string, at: number, content: string, gap: number): number | null {
  const position = wanted.indexOf(content, at);
  if (position >= 0 && position - at <= gap) return position + content.length;
  // The page may show an updated reference or a deletion the text does not have.
  let common = 0;
  while (common < content.length && content[common] === wanted[at + common]) common++;
  if (common < MIN_COMMON) return null;
  const rest = wanted.indexOf(content.slice(-MIN_COMMON), at + common);
  return rest >= 0 && rest - at <= content.length ? rest + MIN_COMMON : at + common;
}

/**
 * `area` is where the paragraph starts. Its text is followed piece by piece from there, because
 * cells of a table and columns share the same height and the same words may stand elsewhere.
 */
function linesOf(pieces: TextPiece[], area: { x: number; top: number }, text: string, exactStart = false): Rect[] {
  const wanted = plain(text);
  const candidates = pieces.filter((piece) => piece.y > area.top && piece.x >= area.x - MAX_OUTDENT && plain(piece.text))
    .sort((a, b) => (Math.abs(a.y - b.y) > 2 ? a.y - b.y : a.x - b.x));
  const found: TextPiece[] = [];
  let at = 0;
  for (const piece of candidates) {
    if (at >= wanted.length) break;
    const last = found.at(-1);
    // Far below the previous line the paragraph has ended, or is cut off.
    if (last && piece.y - last.y > 4 * Math.max(last.height, piece.height)) break;
    const own = plain(piece.text);
    // The number of a list item may stand before the paragraph, in the same piece.
    const content = last || piece.x >= area.x - 4 ? own : plain(piece.text.replace(LIST_NUMBER, ''));
    if (!content || (!last && content === own && piece.x < area.x - 4)) continue;
    if (exactStart && !last && !wanted.startsWith(content)) continue;
    const next = advance(wanted, at, content, found.length ? MAX_GAP : 0);
    if (next === null) continue;
    found.push(piece);
    at = next;
  }
  return found.map((piece) => ({ x: piece.x, y: piece.y - piece.height, width: piece.width, height: piece.height }));
}

export function highlightRects(pieces: TextPiece[], area: { x: number; top: number }, text: string): Rect[] {
  const rects = linesOf(pieces, area, text);
  return rects.length ? rects : [{ x: Math.max(0, area.x - 8), y: area.top, width: 3, height: 14 }];
}

/** How far text may stand above or below its box: it was longer than the box, or the box has grown. */
const slackOf = (box: Rect): number => Math.min(40, box.height * 0.3);
const around = (box: Rect, x: number, y: number): boolean =>
  x >= box.x - 4 && x <= box.x + box.width + 4 && y >= box.y - slackOf(box) && y <= box.y + box.height + slackOf(box) + 4;

/** The lines of a paragraph in a box that is known; the box itself when they cannot be told. */
export function highlightInBox(pieces: TextPiece[], box: Rect, text: string): Rect[] {
  const near = pieces.filter((piece) => around(box, piece.x, piece.y));
  // The plainest reading first: it begins exactly like the paragraph, and inside the box.
  for (const exactStart of [true, false]) {
    for (const top of [box.y, box.y - slackOf(box) - 1]) {
      const rects = linesOf(near, { x: box.x, top }, text, exactStart);
      if (rects.length) return rects;
    }
  }
  return [{ x: box.x, y: box.y, width: box.width, height: box.height }];
}

/**
 * The paragraph someone meant with a click. `anchors` are those that start above, the nearest
 * first; the clicked words decide between columns and cells.
 */
export function pickAnchor(anchors: string[], words: string | null, textOf: (anchor: string) => string | undefined): string | null {
  const known = anchors.filter((anchor) => textOf(anchor) !== undefined);
  const clicked = plain(words ?? '');
  return (clicked && known.find((anchor) => plain(textOf(anchor)!).includes(clicked))) || known[0] || null;
}

interface Placed { place: Place | null }
/** The paragraph someone meant with a click on a slide: the one with the clicked words, in the smallest box there. */
export function pickPlace<T extends Placed>(paragraphs: T[], hit: { page: number; x: number; y: number; text: string | null }, textOf: (paragraph: T) => string): T | null {
  const clicked = plain(hit.text ?? '');
  const says = (paragraph: T): boolean => Boolean(clicked) && plain(textOf(paragraph)).includes(clicked);
  const there = paragraphs
    .flatMap((paragraph) => (paragraph.place?.page === hit.page && paragraph.place.box ? [{ paragraph, box: paragraph.place.box }] : []))
    .sort((a, b) => a.box.width * a.box.height - b.box.width * b.box.height);
  const inside = there.filter(({ box }) => hit.x >= box.x && hit.x <= box.x + box.width && hit.y >= box.y && hit.y <= box.y + box.height);
  return (inside.find(({ paragraph }) => says(paragraph)) ?? there.find(({ paragraph, box }) => around(box, hit.x, hit.y) && says(paragraph)) ?? inside[0])?.paragraph ?? null;
}

/** Letters that agree at the start. */
function common(a: string, b: string): number {
  let length = 0;
  while (length < a.length && a[length] === b[length]) length++;
  return length;
}
/** Share of a text that must be seen before a cut-off cell counts as found. */
const SEEN = 0.6;
const LEAST_SEEN = 6;

/** Every place on a page where the text of a cell stands. Cells may be cut off, and joined with their neighbours. */
export function highlightEverywhere(pieces: TextPiece[], text: string): Rect[] {
  const wanted = plain(text);
  if (!wanted) return [];
  return pieces.flatMap((piece): Rect[] => {
    const own = plain(piece.text);
    const part = (start: number, length: number): Rect => ({ x: piece.x + start / own.length * piece.width, y: piece.y - piece.height, width: length / own.length * piece.width, height: piece.height });
    const at = own.indexOf(wanted);
    if (at >= 0) return [part(at, wanted.length)];
    const same = common(own, wanted);
    if (!own || same < own.length) return same >= Math.max(LEAST_SEEN, wanted.length * SEEN) ? [part(0, same)] : [];
    // The first of several lines in one column.
    const rects = linesOf([piece, ...pieces.filter((other) => other !== piece && Math.abs(other.x - piece.x) < 3 * piece.height && other.y > piece.y + 2)], { x: piece.x, top: piece.y - piece.height }, text, true);
    const covered = plain(pieces.filter((other) => rects.some((rect) => rect.x === other.x && rect.y === other.y - other.height)).map((item) => item.text).join('')).length;
    return covered >= wanted.length * SEEN ? rects : [];
  });
}

interface InSheet { place: { sheet?: string } | null }
/** The cell someone meant with a click on its words; `at` is how far along them, from 0 to 1. */
export function pickCell<T extends InSheet>(paragraphs: T[], sheet: string, words: string | null, at: number, textOf: (paragraph: T) => string): T | null {
  const clicked = plain(words ?? '');
  if (!clicked) return null;
  const there = paragraphs.filter(({ place }) => place?.sheet === sheet).map((paragraph) => ({ paragraph, text: plain(textOf(paragraph)) })).filter(({ text }) => text);
  const whole = there.find(({ text }) => text === clicked) ?? (clicked.length > 3 ? there.find(({ text }) => text.includes(clicked)) : undefined);
  if (whole) return whole.paragraph;
  // Neighbouring cells in one piece: the one under the pointer.
  const position = at * clicked.length;
  return there.flatMap(({ paragraph, text }) => {
    const start = clicked.indexOf(text);
    if (start >= 0) return position >= start && position <= start + text.length ? [{ paragraph, length: text.length }] : [];
    const same = common(clicked, text);
    return same >= Math.max(LEAST_SEEN, text.length * SEEN) && position <= same ? [{ paragraph, length: same }] : [];
  }).sort((a, b) => b.length - a.length)[0]?.paragraph ?? null;
}
