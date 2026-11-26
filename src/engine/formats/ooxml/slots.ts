/** Text that does not stand in paragraphs: picture descriptions, dropdown choices, chart labels, SmartArt, document titles. */
import type { Document } from '@xmldom/xmldom';
import type { ParagraphKind } from '../../types.js';
import type { TextSlot } from '../../units.js';
import { allByLocalName, childByLocalName } from '../xml.js';

const A_NAMESPACE = 'http://schemas.openxmlformats.org/drawingml/2006/main';

/** Parts other than the main ones that can hold such text. */
export const mayHoldSlots = (name: string): boolean =>
  /^word\/charts\/chart(?:Ex)?\d*\.xml$/.test(name) || /^word\/diagrams\/data\d*\.xml$/.test(name) || name === 'docProps/core.xml';

export function slotKind(part: string): ParagraphKind {
  if (/\/(?:charts|diagrams)\//.test(part)) return 'chart';
  return part === 'docProps/core.xml' ? 'properties' : 'picture';
}

/** Names of elements that stand for a picture, shape or object, and describe it. */
const DESCRIBED = new Set(['docPr', 'cNvPr']);
const CORE_TEXT = new Set(['title', 'subject', 'description']);

/** Every place in a part that holds readable text outside paragraphs, in document order. */
export function extractTextSlots(part: string, dom: Document): TextSlot[] {
  const slots: TextSlot[] = [];
  const add = (node: any, text: string, write: (translated: string) => void): void => {
    if (text.trim()) slots.push({ id: `${part}_s_${slots.length}`, partName: part, text, node, write });
  };
  const attribute = (node: any, name: string): void => add(node, node.getAttribute(name) ?? '', (translated) => node.setAttribute(name, translated));
  const content = (node: any): void => add(node, node.textContent ?? '', (translated) => { node.textContent = translated; });

  const root = dom.documentElement as any;
  const rootName: string = root.localName;
  const everything = Array.from(root.getElementsByTagName('*') as any as any[]);

  if (rootName === 'coreProperties') {
    for (const node of everything.filter((item) => CORE_TEXT.has(item.localName))) content(node);
    return slots;
  }
  if (rootName === 'dataModel') {
    // SmartArt: the text of every point.
    for (const node of allByLocalName(root, 't').filter((item) => item.namespaceURI === A_NAMESPACE)) content(node);
    return slots;
  }
  if (rootName === 'chartSpace') {
    // Titles and other rich text, and the labels and names that charts keep a copy of. Numbers are left alone.
    for (const node of everything) {
      if (node.localName === 't' && node.namespaceURI === A_NAMESPACE) content(node);
      else if (node.localName === 'v' && node.parentNode?.localName === 'pt' && ['strCache', 'lvl', 'strLit'].includes(node.parentNode.parentNode?.localName)) content(node);
    }
    return slots;
  }
  for (const node of everything) {
    if (DESCRIBED.has(node.localName)) {
      attribute(node, 'descr');
      attribute(node, 'title');
    } else if (node.localName === 'listItem' && node.hasAttribute('w:displayText') && childByLocalName(node.parentNode, 'listItem')) {
      attribute(node, 'w:displayText');
    }
  }
  return slots;
}
