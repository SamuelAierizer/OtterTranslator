/** The places in a document that hold text, and how to read and write them. The same for every format. */
import { LOOSE_MARKER } from './judge.js';
import { marksIn, readable, type CanonicalText } from './canonical.js';
import { buildPayload, isSafeToRebuild } from './payload.js';
import type { Mark, ParagraphKind, Place } from './types.js';

/** One place in the document: a paragraph, or text that stands elsewhere. */
export interface Unit {
  blockId: string;
  partName: string;
  /** What is sent, in order. */
  segments: string[];
  kind: ParagraphKind;
  /** A second copy of something that is already shown and reported. */
  copy: boolean;
  /** The unit it is a copy of, where that is certain. */
  original?: Unit;
  /** Where it is shown, if the format knows. */
  place: Place | null;
  /** What the markers in its segments stand for. */
  marks: Record<string, Mark>;
  /** What a reader sees with the given translations. */
  read(texts: string[]): string;
  /** Puts the translations in place. Returns false when that would not be safe; nothing is changed then. */
  write(texts: string[], byHand?: boolean): boolean;
}

export interface MarkedText extends CanonicalText {
  blockId: string;
  partName: string;
  kind: ParagraphKind;
  copy?: boolean;
  place?: Place | null;
  /** What an object shows. */
  shown(id: string): string;
  describe(id: string): Mark | null;
  /** Puts a canonical text in place that was checked to fit. */
  put(text: string): void;
}

export function markedUnit(source: MarkedText): Unit {
  const payload = buildPayload(source.text, source.styleMap);
  return {
    blockId: source.blockId,
    partName: source.partName,
    kind: source.kind,
    copy: source.copy ?? false,
    place: source.place ?? null,
    segments: payload.segments,
    marks: marksIn(payload.segments, source.describe),
    read: (texts) => readable(payload.assemble(texts), source.shown),
    write: (texts, byHand) => {
      const result = payload.assemble(texts);
      // Nothing to change: it is best left exactly as it is.
      if (result === source.text) return true;
      if (!isSafeToRebuild(source.text, result, byHand, payload.unmarked)) return false;
      source.put(result);
      return true;
    },
  };
}

/** Plain text outside paragraphs. */
export interface TextSlot {
  id: string;
  partName: string;
  text: string;
  /** The element that holds it. */
  node?: any;
  write(translated: string): void;
}

export function slotUnit(slot: TextSlot, kind: ParagraphKind, place: Place | null = null): Unit {
  // Text that looks like a marker travels as an object, as it does in paragraphs.
  const literals = new Map<string, any>();
  const text = slot.text.replace(LOOSE_MARKER, (match) => {
    const id = `o${literals.size + 1}`;
    literals.set(id, { literal: match, kind: 'content' });
    return `[${id}/]`;
  });
  const literal = (id: string): string => literals.get(id)?.literal ?? '';
  return markedUnit({
    blockId: slot.id, partName: slot.partName, kind, place, text, styleMap: literals,
    shown: literal,
    describe: (id) => (literals.has(id) ? { kind: 'text', text: literal(id) } : null),
    put: (result) => slot.write(result.replace(/\[(o\d+)\/\]/g, (_match, id: string) => literal(id))),
  });
}
