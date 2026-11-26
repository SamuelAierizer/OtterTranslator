/** Word documents: where their text is, and what has to follow when it changes. */
import type { Document } from '@xmldom/xmldom';
import type { Issue, TranslationBlock } from '../../types.js';
import { markedUnit, slotUnit, type Unit } from '../../units.js';
import type { OpenedDocument } from '../format.js';
import { linkCopies } from '../ooxml/copies.js';
import { extractTextSlots, mayHoldSlots, slotKind } from '../ooxml/slots.js';
import { DocxHandler } from './handler.js';
import { switchLanguage } from './language.js';
import { describe, isCopy, paragraphKind, shown } from './outline.js';
import { extractBlocksFromDOM } from './parse.js';
import { reconstructParagraph } from './rebuild.js';
import { measureRoom } from './room.js';

function paragraphUnit(block: TranslationBlock, dom: Document): Unit {
  const { styleMap } = block;
  return markedUnit({
    blockId: block.id, partName: block.partName, kind: paragraphKind(block.wpNode), copy: isCopy(block.wpNode), text: block.text, styleMap,
    shown: (id) => shown(styleMap.get(id)),
    describe: (id) => describe(id, styleMap.get(id)),
    put: (text) => reconstructParagraph(dom, block.wpNode, text, styleMap),
  });
}

/** Whether a part shows text that this engine cannot reach. */
const hasUnreachableText = (dom: Document): boolean => ['w:object', 'w:ruby', 'w:altChunk'].some((name) => dom.getElementsByTagName(name).length > 0);

const SKIPPED = 'Embedded objects or similar content in this part of the document could not be translated.';

export function openDocx(buffer: Buffer): OpenedDocument {
  const file = new DocxHandler(buffer);
  const parts = file.load();
  const otherParts = file.partNames().filter((name) => mayHoldSlots(name) && file.readOptional(name));
  const nodes = new Map<Unit, any>();
  const paragraphs = parts.flatMap((part) => extractBlocksFromDOM(file.dom(part), part).map((block) => {
    const unit = paragraphUnit(block, file.dom(part));
    nodes.set(unit, block.wpNode);
    return unit;
  }));
  // Last, because units are written from the end: pictures must carry their translated
  // description when the paragraph around them is rebuilt with copies of them.
  const slots = [...parts, ...otherParts].flatMap((part) => extractTextSlots(part, file.dom(part)).map((slot) => (
    slotUnit({ ...slot, write: (text) => { slot.write(text); file.markChanged(part); } }, slotKind(part)))));
  const units = [...paragraphs, ...slots].filter((unit) => unit.segments.length > 0);
  linkCopies(units, nodes);

  return {
    units,
    startWriting({ from, to }) {
      const stylesPart = file.related(file.main, 'styles');
      const styles = stylesPart ? file.readOptional(stylesPart) : null;
      const blockIds = new Map(units.flatMap((unit) => (nodes.has(unit) ? [[nodes.get(unit), unit.blockId] as const] : [])));
      const rooms = parts.map((part) => measureRoom(file.dom(part), part, styles, blockIds));
      const languages = switchLanguage(styles, from, to);
      if (stylesPart && styles) file.markChanged(stylesPart);
      return {
        // A paragraph that kept only part of its source still reads as the target language.
        written: (unit, translated) => { if (nodes.has(unit)) languages.mark(nodes.get(unit), translated); },
        finish: () => [
          ...rooms.flatMap((room) => room.adjust()),
          ...parts.filter((part) => hasUnreachableText(file.dom(part))).map((part): Issue => ({ code: 'skipped-text', blockId: part, partName: part, source: '', detail: SKIPPED })),
        ],
      };
    },
    toBuffer: () => file.toBuffer(),
  };
}
