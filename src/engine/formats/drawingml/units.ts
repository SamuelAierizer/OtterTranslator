/** Units made from the paragraphs of a DrawingML part, and the links between texts that repeat. */
import type { Document } from '@xmldom/xmldom';
import type { ParagraphKind, Place } from '../../types.js';
import { markedUnit, type Unit } from '../../units.js';
import { ancestor } from '../xml.js';
import { A_NAMESPACE, describeInParagraph, hasText, readParagraph, shownInParagraph, writeParagraph } from './paragraph.js';

export interface DrawingUnitsOptions {
  part: string;
  dom: Document;
  kind(paragraph: any): ParagraphKind;
  place(paragraph: any): Place | null;
  /** Paragraphs to leave out. */
  only?(paragraph: any): boolean;
  /** Called after a paragraph was written. */
  changed(): void;
}

/** A unit for each paragraph with text, in reading order. */
export function drawingUnits(options: DrawingUnitsOptions): Array<{ unit: Unit; paragraph: any }> {
  const { part, dom, kind, place, only, changed } = options;
  const paragraphs = Array.from(dom.getElementsByTagNameNS(A_NAMESPACE, 'p') as any as any[]);
  return paragraphs.flatMap((paragraph, index) => {
    if (!hasText(paragraph) || (only && !only(paragraph))) return [];
    const { text, styleMap } = readParagraph(paragraph);
    const unit = markedUnit({
      blockId: `${part}_p_${index}`, partName: part, kind: kind(paragraph), place: place(paragraph),
      // Programs that cannot read the newer markup read this copy of it.
      copy: Boolean(ancestor(paragraph, (item) => item.localName === 'Fallback')),
      text, styleMap,
      shown: (id) => shownInParagraph(styleMap.get(id)),
      describe: (id) => describeInParagraph(id, styleMap.get(id)),
      put: (result) => { writeParagraph(paragraph, result, styleMap); changed(); },
    });
    return unit.segments.length ? [{ unit, paragraph }] : [];
  });
}

/** Later units with the same text as an earlier one are copies of it: the person reads and corrects the text once. */
export function linkRepeats(units: Unit[]): void {
  const first = new Map<string, Unit>();
  for (const unit of units) {
    const key = unit.segments.join('\0');
    const earlier = first.get(key);
    if (!earlier) first.set(key, unit);
    else if (!unit.copy) { unit.copy = true; unit.original = earlier.original ?? earlier; }
  }
}
