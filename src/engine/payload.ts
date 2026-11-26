/**
 * Decides which parts of a paragraph's canonical text a translator needs to see, and puts the
 * translations back. What is never sent can never be lost or moved: spaces, objects and formatting
 * at the edges, invisible anchors (bookmarks, floating pictures), tabs, page breaks, bare numbers.
 */
import { mark, unmark, type Base } from './base-format.js';
import { BREAKS_KEY } from './canonical.js';
import { isWellFormed } from './tags.js';
import { isWorthTranslating } from './worth.js';

/** Goes up whenever a document is cut into other segments than before: what was stored no longer fits then. */
export const CUT = 2;

export interface Payload {
  /** What to translate, in order. Each has a letter, is well formed and has no space at its ends. */
  segments: string[];
  /** Formatting that is not marked in the segments: when everything else takes over, there may be none left of it. */
  unmarked: Set<string>;
  /** The canonical text with the given translations. A segment given back unchanged is exact. */
  assemble(translated: string[]): string;
}

type Token =
  | { kind: 'text' | 'tab' | 'break'; text: string; boundary?: boolean }
  | { kind: 'open' | 'close'; text: string; id: string }
  | { kind: 'object'; text: string; anchor: boolean };

function tokenize(canonical: string, styleMap: Map<string, any>): Token[] {
  const breaks: any[] = styleMap.get(BREAKS_KEY) ?? [];
  let breakIndex = 0;
  let containers = 0;
  return canonical.split(/(\[(?:\/?[fh]\d+|o\d+\/|br\/)\]|\t)/).filter(Boolean).map((text): Token => {
    const tag = text.match(/^\[(\/?)([fh]\d+)\]$/);
    if (tag) {
      if (tag[2][0] === 'h') containers += tag[1] ? -1 : 1;
      return { kind: tag[1] ? 'close' : 'open', text, id: tag[2] };
    }
    if (text === '\t') return { kind: 'tab', text, boundary: containers === 0 };
    if (text === '[br/]') {
      return { kind: 'break', text, boundary: containers === 0 && Boolean(breaks[breakIndex++]?.boundary) };
    }
    const object = text.match(/^\[(o\d+)\/\]$/);
    return object ? { kind: 'object', text, anchor: styleMap.get(object[1])?.kind === 'anchor' } : { kind: 'text', text };
  });
}

const join = (tokens: Token[]): string => tokens.map((token) => token.text).join('');
const isBlank = (token: Token): boolean => token.kind === 'object' || token.kind === 'break' || token.kind === 'tab' || (token.kind === 'text' && !token.text.trim());

/** Index of the close that matches the open at `start`, or -1. */
function matching(tokens: Token[], start: number): number {
  let depth = 0;
  for (let i = start; i < tokens.length; i++) {
    if (tokens[i].kind === 'open') depth++;
    else if (tokens[i].kind === 'close' && --depth === 0) return i;
  }
  return -1;
}

/** A run of tokens between two boundaries. */
interface Chunk {
  /** Canonical text around and of the segment. */
  prefix: string;
  original: string;
  suffix: string;
  /** What is sent, or null when there is nothing to translate. */
  segment: string | null;
  /** The formatting that is not marked in it. */
  base: Base | null;
  anchors: Anchor[];
}

interface Anchor {
  text: string;
  /** Words of the same container before it, and in total. */
  wordsBefore: number;
  words: number;
  container: string | null;
}

function splitEdges(tokens: Token[]): [prefix: Token[], inner: Token[], suffix: Token[]] {
  let start = 0;
  let end = tokens.length;
  for (;;) {
    const first = tokens[start];
    const last = tokens[end - 1];
    if (start >= end) break;
    if (isBlank(first)) { start++; continue; }
    if (isBlank(last)) { end--; continue; }
    if (first.kind === 'open') {
      const close = start + matching(tokens.slice(start, end), 0);
      if (tokens.slice(start + 1, close).every(isBlank)) { start = close + 1; continue; }
      if (close === end - 1) { start++; end--; continue; }
    }
    if (last.kind === 'close') {
      let open = end - 1;
      while (open > start && matching(tokens.slice(0, end), open) !== end - 1) open--;
      if (tokens[open].kind === 'open' && tokens.slice(open + 1, end - 1).every(isBlank)) { end = open; continue; }
    }
    break;
  }
  const prefix = tokens.slice(0, start);
  const inner = tokens.slice(start, end).map((token) => ({ ...token }));
  const suffix = tokens.slice(end);
  // Spaces at the outer ends of the text itself.
  if (inner.length && inner[0].kind === 'text') {
    const trimmed = inner[0].text.trimStart();
    prefix.push({ kind: 'text', text: inner[0].text.slice(0, inner[0].text.length - trimmed.length) });
    inner[0].text = trimmed;
  }
  const last = inner.at(-1);
  if (last?.kind === 'text') {
    const trimmed = last.text.trimEnd();
    suffix.unshift({ kind: 'text', text: last.text.slice(trimmed.length) });
    last.text = trimmed;
  }
  return [prefix, inner, suffix];
}

const countWords = (text: string): number => (text.match(/\S+/g) ?? []).length;

/** Takes anchors out, remembering about where they stood. */
function liftAnchors(tokens: Token[]): { sent: string; anchors: Anchor[] } {
  const anchors: Anchor[] = [];
  const open: string[] = [];
  const seen = new Map<string | null, string>([[null, '']]);
  let sent = '';
  for (const token of tokens) {
    const container = open.at(-1) ?? null;
    if (token.kind === 'object' && token.anchor) {
      anchors.push({ text: token.text, wordsBefore: countWords(seen.get(container)!), words: 0, container });
      continue;
    }
    if (token.kind === 'open' && token.id[0] === 'h') { open.push(token.id); seen.set(token.id, ''); }
    if (token.kind === 'close' && token.id[0] === 'h') open.pop();
    if (token.kind === 'text' || token.kind === 'tab' || token.kind === 'break') {
      const text = token.kind === 'text' ? token.text : ' ';
      for (const key of new Set([null, ...open])) seen.set(key, seen.get(key)! + text);
      // An anchor between two spaces would leave a double space behind.
      sent += token.kind === 'text' && /\s$/.test(sent) && anchors.length ? token.text.replace(/^ +/, '') : token.text;
    } else sent += token.text;
  }
  for (const anchor of anchors) anchor.words = countWords(seen.get(anchor.container)!);
  return { sent, anchors };
}

/** Puts anchors back at word boundaries, at about the same share of the words, in order. */
function placeAnchors(text: string, anchors: Anchor[]): string {
  if (!anchors.length) return text;
  const pieces = text.split(/(\[(?:\/?[fh]\d+|o\d+\/|br\/)\]|\t)/);
  // Every place an anchor may stand: [offset in text, container, words of that container before it].
  const places: Array<{ offset: number; container: string | null; words: Map<string | null, number> }> = [];
  const words = new Map<string | null, number>([[null, 0]]);
  const open: string[] = [];
  let offset = 0;
  let inWord = false;
  const mark = (at: number): void => { places.push({ offset: at, container: open.at(-1) ?? null, words: new Map(words) }); };
  pieces.forEach((piece, index) => {
    if (index % 2) {
      const tag = piece.match(/^\[(\/?)(h\d+)\]$/);
      if (tag?.[1]) { mark(offset); open.pop(); }
      if (!inWord) mark(offset);
      if (tag && !tag[1]) { open.push(tag[2]); words.set(tag[2], 0); mark(offset + piece.length); }
      if (piece === '\t' || piece === '[br/]') inWord = false;
    } else {
      for (const match of piece.matchAll(/\s+|\S+/g)) {
        if (!match[0].trim()) { inWord = false; continue; }
        if (!inWord) mark(offset + match.index);
        for (const key of new Set([null, ...open])) if (!inWord || key !== null) words.set(key, words.get(key)! + (inWord ? 0 : 1));
        inWord = true;
      }
    }
    offset += piece.length;
  });
  mark(text.length);

  let result = '';
  let done = 0;
  for (const anchor of anchors) {
    const candidates = places.filter((place) => place.offset >= done && place.container === anchor.container);
    // With nothing left in its own container, the end of the text is always safe.
    const total = words.get(anchor.container) ?? 0;
    const wanted = anchor.words ? (anchor.wordsBefore / anchor.words) * total : 0;
    const best = candidates.reduce<(typeof places)[number] | null>((found, place) => (
      !found || Math.abs((place.words.get(anchor.container) ?? 0) - wanted) < Math.abs((found.words.get(anchor.container) ?? 0) - wanted) ? place : found), null)
      ?? places.filter((place) => place.offset >= done).at(-1)!;
    result += text.slice(done, best.offset) + anchor.text;
    done = best.offset;
  }
  return result + text.slice(done);
}

export function buildPayload(canonical: string, styleMap: Map<string, any>): Payload {
  // Alternating chunk, boundary, chunk. Formatting open at a boundary is closed and reopened there.
  const parts: Array<{ tokens: Token[] } | { boundary: string }> = [];
  let tokens: Token[] = [];
  let format: string | null = null;
  for (const token of tokenize(canonical, styleMap)) {
    if ((token.kind === 'tab' || token.kind === 'break') && token.boundary) {
      if (format) tokens.push({ kind: 'close', text: `[/${format}]`, id: format });
      parts.push({ tokens }, { boundary: format ? `[${format}]${token.text}[/${format}]` : token.text });
      tokens = format ? [{ kind: 'open', text: `[${format}]`, id: format }] : [];
      continue;
    }
    if (token.kind === 'open' && token.id[0] === 'f') format = token.id;
    if (token.kind === 'close' && token.id[0] === 'f') format = null;
    tokens.push(token);
  }
  parts.push({ tokens });

  const chunks = parts.map((part): Chunk | string => {
    if ('boundary' in part) return part.boundary;
    const [prefix, inner, suffix] = splitEdges(part.tokens);
    const lifted = liftAnchors(inner);
    const { sent, base } = unmark(lifted.sent);
    return { prefix: join(prefix), original: join(inner), suffix: join(suffix), segment: isWorthTranslating(sent) ? sent : null, base, anchors: lifted.anchors };
  });
  const segments = chunks.flatMap((chunk) => (typeof chunk === 'string' || chunk.segment === null ? [] : [chunk.segment]));

  return {
    segments,
    unmarked: new Set(chunks.flatMap((chunk) => (typeof chunk === 'string' || chunk.segment === null || !chunk.base ? [] : [chunk.base.format]))),
    assemble(translated: string[]): string {
      if (translated.length !== segments.length) throw new RangeError(`Expected ${segments.length} translations, got ${translated.length}`);
      let index = 0;
      const text = chunks.map((chunk) => {
        if (typeof chunk === 'string') return chunk;
        if (chunk.segment === null) return chunk.prefix + chunk.original + chunk.suffix;
        const reply = translated[index++];
        return chunk.prefix + (reply === chunk.segment ? chunk.original : mark(placeAnchors(reply, chunk.anchors), chunk.base)) + chunk.suffix;
      }).join('');
      // Undo the split where nothing stands between the two halves: formats never have one look twice in a row.
      return text.replace(/\[\/(f\d+)\]\[\1\]/g, '');
    },
  };
}

/**
 * Whether `result` can replace `canonical`: the same containers, objects, breaks and tabs, the same
 * set of formats, properly nested. Unlike `validateTags`, a format may be used more than once; by
 * hand, or if it is one of `optional`, it may also be left out.
 */
export function isSafeToRebuild(canonical: string, result: string, byHand = false, optional: Set<string> = new Set()): boolean {
  const sorted = (text: string, pattern: RegExp): string => (text.match(pattern) ?? []).sort().join();
  const formats = (text: string): string[] => [...new Set(text.match(/\[f\d+\]/g))].sort();
  const sameFormats = formats(result).every((format) => canonical.includes(format))
    && formats(canonical).every((format) => byHand || optional.has(format.slice(1, -1)) || result.includes(format));
  return isWellFormed(result) && sameFormats
    && sorted(canonical, /\[h\d+\]|\[o\d+\/\]|\[br\/\]|\t/g) === sorted(result, /\[h\d+\]|\[o\d+\/\]|\[br\/\]|\t/g);
}
