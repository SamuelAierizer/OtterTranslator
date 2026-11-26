/**
 * Decides what to do with one reply from a translator: repair what is certain, reject what would
 * damage the document, flag what a person should look at. Pure; asking again is the caller's job.
 */
import { isWellFormed, normalizeTranslation, validateTags } from './tags.js';
import type { FlagCode } from './types.js';

export type Rejection = 'markers' | 'no-text' | 'empty-marker' | 'object-order' | 'object-moved';

export interface Verdict {
  accepted: boolean;
  /** The repaired reply, or the source when not accepted. */
  text: string;
  reason: Rejection | null;
  flags: FlagCode[];
}

const MARKER = /\[(?:\/?[fh]\d+|o\d+\/|br\/)\]/g;
/**
 * How translators misspell markers: other case, full-width brackets, spaces, a backslash, `[o1]`.
 * Repetitions are bounded so that hostile input cannot make matching slow.
 */
export const LOOSE_MARKER = /[[［]\s{0,3}(?:([/\\]?)\s{0,3}([fho])\s{0,3}(\d{1,6})\s{0,3}(\/?)|br\s{0,3}\/?)\s{0,3}[\]］]/gi;

// eslint-disable-next-line no-control-regex
const ILLEGAL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** Text a reader sees: without markers. */
export const visibleText = (text: string): string => text.replace(MARKER, '');

/** Removes what must never reach a document, and flattens newlines. Tabs stay. */
export function cleanReply(text: string): string {
  return text.replace(ILLEGAL, '').split(/[\r\n\u0085\u2028\u2029]+/).map((line, i, lines) => {
    const start = i > 0 ? line.replace(/^[ \u00a0]+/, '') : line;
    return i < lines.length - 1 ? trimSpacesEnd(start) : start;
  }).filter((line, i, lines) => line || lines.length === 1).join(' ');
}

// `/[ ]+$/` is quadratic on long runs of spaces, so trailing spaces are counted by hand.
function trimSpacesEnd(text: string): string {
  let end = text.length;
  while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\u00a0')) end--;
  return text.slice(0, end);
}

function repairSpelling(source: string, reply: string): string {
  const known = new Set(source.match(MARKER));
  const repaired = reply.replace(LOOSE_MARKER, (match, slash: string | undefined, kind: string | undefined, id: string | undefined, end: string | undefined) => {
    const marker = kind === undefined ? '[br/]'
      : kind.toLowerCase() === 'o' ? `[o${id}/]`
        : end ? match : `[${slash ? '/' : ''}${kind.toLowerCase()}${id}]`;
    return known.has(marker) ? marker : match;
  });
  // [f1]x[f1]: a closer written as a second opener, when there is no other reading.
  return [...known].filter((marker) => /^\[[fh]/.test(marker)).reduce((text, opener) => {
    const closer = `[/${opener.slice(1)}`;
    const first = text.indexOf(opener);
    const second = text.indexOf(opener, first + 1);
    if (text.includes(closer) || second < 0 || text.indexOf(opener, second + 1) >= 0) return text;
    return text.slice(0, second) + closer + text.slice(second + opener.length);
  }, repaired);
}

interface Piece { marker: boolean; text: string }

function pieces(text: string): Piece[] {
  return text.split(/(\[(?:\/?[fh]\d+|o\d+\/|br\/)\])/).map((piece, i) => ({ marker: i % 2 === 1, text: piece })).filter((piece) => piece.text);
}

const isOpener = (marker: string): boolean => /^\[[fh]/.test(marker);
const isObject = (marker: string): boolean => marker.startsWith('[o');
const WORD = /[\p{L}\p{N}]/u;

/** For each marker, whether a space stands between it and the nearest visible character on each side. */
function spacesAround(list: Piece[]): Map<string, { before: boolean; after: boolean; inside: boolean }> {
  const around = new Map<string, { before: boolean; after: boolean; inside: boolean }>();
  list.forEach((piece, index) => {
    if (!piece.marker) return;
    const look = (step: 1 | -1): boolean => {
      for (let i = index + step; list[i]; i += step) {
        if (list[i].marker) continue;
        if (step < 0 ? /\s$/.test(list[i].text) : /^\s/.test(list[i].text)) return true;
        return false;
      }
      return false;
    };
    const next = list[index + 1];
    const previous = list[index - 1];
    const inside = isOpener(piece.text) ? Boolean(next && !next.marker && /^\s/.test(next.text)) : Boolean(previous && !previous.marker && /\s$/.test(previous.text));
    around.set(piece.text, { before: look(-1), after: look(1), inside });
  });
  return around;
}

function repairSpaces(source: string, reply: string): string {
  const original = spacesAround(pieces(source));
  let list = pieces(reply);

  // Spaces just inside a pair belong outside it, unless the source has them inside.
  list.forEach((piece, index) => {
    if (!piece.marker || isObject(piece.text) || piece.text === '[br/]' || original.get(piece.text)?.inside) return;
    const step = isOpener(piece.text) ? 1 : -1;
    const inner = list[index + step];
    const outer = list[index - step];
    if (!inner || inner.marker || !inner.text.trim()) return;
    const trimmed = step > 0 ? inner.text.replace(/^[ \u00a0]+/, '') : trimSpacesEnd(inner.text);
    if (trimmed === inner.text) return;
    inner.text = trimmed;
    if (!outer) return;
    if (outer.marker) piece.text = step > 0 ? ` ${piece.text}` : `${piece.text} `;
    else if (step > 0 ? !/\s$/.test(outer.text) : !/^[\s\p{P}]/u.test(outer.text)) outer.text = step > 0 ? `${outer.text} ` : ` ${outer.text}`;
  });
  list = pieces(list.map((piece) => piece.text).join(''));

  // Where words now touch across a marker, the space the source had there comes back.
  const visibleNeighbour = (index: number, step: 1 | -1): string => {
    for (let i = index + step; list[i]; i += step) {
      if (!list[i].marker && list[i].text) return step < 0 ? [...list[i].text].at(-1)! : [...list[i].text][0];
    }
    return '';
  };
  const out: string[] = [];
  // Whether a space already stands since the last visible character: one per group of markers.
  let spaced = true;
  list.forEach((piece, index) => {
    if (!piece.marker) { out.push(piece.text); spaced = /\s$/.test(piece.text); return; }
    const space = original.get(piece.text);
    if (!space || piece.text === '[br/]' || !WORD.test(visibleNeighbour(index, -1)) || !WORD.test(visibleNeighbour(index, 1))) {
      out.push(piece.text);
      return;
    }
    const before = !spaced && space.before && (isOpener(piece.text) || isObject(piece.text));
    if (before) spaced = true;
    // After the last closer of a group, so that the space ends up outside all of them.
    const lastCloser = !list[index + 1]?.marker || !list[index + 1].text.startsWith('[/');
    const followed = /^\s/.test(list[index + 1]?.text ?? '');
    const after = space.after && !followed && (isObject(piece.text) || (!isOpener(piece.text) && lastCloser && !spaced));
    if (after) spaced = true;
    out.push(`${before ? ' ' : ''}${piece.text}${after ? ' ' : ''}`);
  });
  const text = out.join('');
  return / {2}/.test(source) ? text : text.replace(/ {2,}/g, ' ');
}

function repair(source: string, reply: string, spaced: boolean): string {
  let text = cleanReply(reply);
  if (!/^\s/.test(source)) text = text.replace(/^[ \u00a0]+/, '');
  if (!/\s$/.test(source)) text = trimSpacesEnd(text);
  text = repairSpelling(source, text);
  // Everything below reads markers, so it only makes sense once they are all there.
  if (!validateTags(source, text)) return text;
  text = normalizeTranslation(source, text);
  return spaced && text !== source ? repairSpaces(source, text) : text;
}

/** Every object with the containers around it and whether text comes before and after. */
function objectPlaces(text: string): Array<{ id: string; containers: string; first: boolean; last: boolean }> {
  const list = pieces(text);
  const open: string[] = [];
  const seen = (from: Piece[]): boolean => from.some((piece) => !piece.marker && piece.text.trim());
  return list.flatMap((piece, index) => {
    if (!piece.marker) return [];
    const container = piece.text.match(/^\[(\/?)(h\d+)\]$/);
    if (container) { if (container[1]) open.pop(); else open.push(container[2]); }
    if (!isObject(piece.text)) return [];
    return [{ id: piece.text, containers: open.join(), first: !seen(list.slice(0, index)), last: !seen(list.slice(index + 1)) }];
  });
}

/** Pairs with visible text, an object or a break inside. Assumes well-formed text. */
function filledPairs(text: string): Set<string> {
  const filled = new Set<string>();
  const open: string[] = [];
  for (const piece of pieces(text)) {
    if (piece.marker && isOpener(piece.text)) open.push(piece.text);
    else if (piece.marker && piece.text.startsWith('[/')) open.pop();
    else if (piece.marker || piece.text.trim()) open.forEach((opener) => filled.add(opener));
  }
  return filled;
}

/** Words that no formatting marks. */
const wordsOutside = (text: string): number => (visibleText(text.replace(/\[(f\d+)\][^]*?\[\/\1\]/g, ' ')).match(/\p{L}+/gu) ?? []).length;

function rejection(source: string, text: string): Rejection | null {
  if (!validateTags(source, text)) return 'markers';
  if (/[\p{L}\p{N}]/u.test(visibleText(source)) && !/[\p{L}\p{N}]/u.test(visibleText(text))) return 'no-text';
  const filled = filledPairs(text);
  if (wordsOutside(source) >= 3 && !wordsOutside(text)) return 'empty-marker';
  if ([...filledPairs(source)].some((pair) => !filled.has(pair))) return 'empty-marker';
  const before = objectPlaces(source);
  const after = objectPlaces(text);
  if (before.some((place, i) => place.id !== after[i].id)) return 'object-order';
  if (before.some((place, i) => place.containers !== after[i].containers || (place.first && !after[i].first) || (place.last && !after[i].last))) return 'object-moved';
  return null;
}

/**
 * The numbers in a text, sorted, without separators, which differ between languages. A plain space
 * is ambiguous ("1 250" is one number, "5 6" may be two), so both readings are compared.
 */
function sameNumbers(a: string, b: string): boolean {
  const numbers = (text: string, separators: RegExp): string => (text.replace(separators, '').match(/\d+/g) ?? []).sort().join();
  return [/(?<=\d)[.,'’\u00a0\u202f ](?=\d)/g, /(?<=\d)[.,'’\u00a0\u202f](?=\d)/g].some((separators) => numbers(a, separators) === numbers(b, separators));
}

function flagsFor(source: string, text: string, to: string): FlagCode[] {
  const before = visibleText(source).trim();
  const after = visibleText(text).trim();
  const flat = (value: string): string => value.toLowerCase().replace(/\s+/g, ' ');
  const flags: FlagCode[] = [];
  // Names, codes and labels legitimately stay; a sentence has several ordinary words.
  if (flat(before) === flat(after) && (before.match(/(?<![\p{L}\p{N}])\p{L}{2,}(?![\p{L}\p{N}])/gu) ?? []).length >= 4) flags.push('untranslated');
  if (before.length >= 40 && !/^(?:zh|ja|ko)\b/i.test(to)) {
    if (after.length < before.length * 0.6) flags.push('shortened');
    else if (after.length >= before.length * 1.9) flags.push('lengthened');
  }
  if (!sameNumbers(before, after)) flags.push('numbers-changed');
  return flags;
}

export function judge(source: string, reply: string, options: { to?: string } = {}): Verdict {
  const to = options.to ?? '';
  const text = repair(source, reply, !/^(?:zh|ja|th)\b/i.test(to));
  const reason = rejection(source, text);
  if (reason) return { accepted: false, text: source, reason, flags: [] };
  return { accepted: true, text, reason: null, flags: flagsFor(source, text, to) };
}

/** What a person should know about an accepted translation. */
export const flagsOf = (source: string, text: string, to = ''): FlagCode[] => flagsFor(source, text, to);

const count = (text: string, item: string): number => text.split(item).length - 1;

/**
 * Checks what a person typed in place of a translation. Formatting is theirs to use or leave out;
 * what has a place in the document (links, pictures, notes, breaks, tabs) must still be there, once.
 */
export function checkEdit(source: string, edited: string): { ok: true; text: string } | { ok: false; problem: string } {
  const text = cleanReply(edited);
  const fail = (problem: string): { ok: false; problem: string } => ({ ok: false, problem });
  const kept = (pattern: RegExp): string[] => [...new Set(source.match(pattern))];
  for (const object of kept(/\[o\d+\/\]/g)) {
    if (!text.includes(object)) return fail('A picture or other object is missing. It must stay in the text.');
    if (count(text, object) > count(source, object)) return fail('A picture or other object is in the text twice.');
  }
  for (const opener of kept(/\[h\d+\]/g)) {
    if (!text.includes(opener)) return fail('A link or similar part is missing. It must stay in the text, but its words may change.');
    if (count(text, opener) > count(source, opener)) return fail('A link or similar part is in the text twice.');
  }
  const known = new Set(source.match(MARKER));
  if (!isWellFormed(text) || [...text.matchAll(MARKER)].some(([marker]) => marker !== '[br/]' && !known.has(marker))) {
    return fail('The formatting does not belong to this text.');
  }
  if (count(text, '[br/]') !== count(source, '[br/]')) return fail('The text must have as many line breaks as the original.');
  if (count(text, '\t') !== count(source, '\t')) return fail('The text must have as many tabs as the original.');
  return { ok: true, text };
}
