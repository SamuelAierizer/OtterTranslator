/** Prepares a copy of a Word document for rendering: anchors tell where each paragraph ended up. */
import type { Document } from '@xmldom/xmldom';
import { anchorName } from '../anchors.js';
import { DocxHandler } from './handler.js';
import { isCopy } from './outline.js';

const elements = (node: any): any[] => (Array.from(node.childNodes) as any[]).filter((child) => child.nodeType === 1);
const all = (dom: Document, name: string): any[] => Array.from(dom.getElementsByTagName(name)) as any[];

/** Fields that bring in content from elsewhere. */
const FOREIGN_FIELD = /^\s*(?:INCLUDETEXT|INCLUDEPICTURE|INCLUDE|IMPORT|DDE|DDEAUTO|LINK|DATABASE|EMBED|RD|MACROBUTTON|GOTOBUTTON|MERGEFIELD\s+\S*:)\b/i;

function addAnchors(dom: Document, partName: string, nextId: { value: number }): void {
  // Counted before anything else, exactly as blocks are.
  all(dom, 'w:p').forEach((paragraph, index) => {
    // An anchor in an empty paragraph can change the layout.
    if (isCopy(paragraph) || !(Array.from(paragraph.getElementsByTagName('w:t')) as any[]).some((text) => text.textContent.trim())) return;
    const name = anchorName(`${partName}_p_${index}`);
    const properties = elements(paragraph).find((child) => child.nodeName === 'w:pPr');
    const place = (anchor: string, before: any): void => {
      const id = String(nextId.value++);
      for (const kind of ['w:bookmarkStart', 'w:bookmarkEnd']) {
        const mark = dom.createElementNS(paragraph.namespaceURI, kind);
        mark.setAttribute('w:id', id);
        if (kind === 'w:bookmarkStart') mark.setAttribute('w:name', anchor);
        paragraph.insertBefore(mark, before);
      }
    };
    // Only at the start: an anchor further down makes LibreOffice scroll a cell that hides text.
    place(name, properties ? properties.nextSibling : paragraph.firstChild);
  });
}

/** Empties the code of foreign fields. A code may be spread over several runs. */
function removeForeignFields(dom: Document): void {
  const open: Array<{ code: any[]; separated: boolean }> = [];
  const close = (code: any[]): void => {
    if (FOREIGN_FIELD.test(code.map((node) => node.textContent).join(''))) for (const node of code) node.textContent = '';
  };
  for (const node of all(dom, '*')) {
    if (node.nodeName === 'w:fldChar') {
      const type = node.getAttribute('w:fldCharType');
      if (type === 'begin') open.push({ code: [], separated: false });
      else if (type === 'separate') { const field = open.at(-1); if (field) field.separated = true; }
      else close(open.pop()?.code ?? []);
    } else if (node.nodeName === 'w:instrText') {
      const field = open.at(-1);
      if (field && !field.separated) field.code.push(node);
      else if (FOREIGN_FIELD.test(node.textContent)) node.textContent = '';
    } else if (node.nodeName === 'w:fldSimple' && FOREIGN_FIELD.test(node.getAttribute('w:instr') ?? '')) {
      node.setAttribute('w:instr', '');
    }
  }
  for (const field of open) close(field.code);
}

function removeForeignContent(dom: Document): void {
  removeForeignFields(dom);
  for (const name of ['w:altChunk', 'w:subDoc', 'w:mailMerge', 'w:attachedTemplate']) for (const node of all(dom, name)) node.parentNode.removeChild(node);
  for (const node of all(dom, '*')) {
    for (const attribute of Array.from(node.attributes) as any[]) {
      if (/^(?:src|href|o:href|o:althref|link)$/i.test(attribute.name) && /^\s*(?:[a-z][a-z0-9+.-]*:|\\\\|\/\/)/i.test(attribute.value)) node.removeAttribute(attribute.name);
    }
  }
}

/** A copy of the document whose paragraphs can be found again, without content from elsewhere. */
export function prepareDocx(buffer: Buffer): DocxHandler {
  const file = new DocxHandler(buffer);
  const parts = file.load();
  const ids = parts.flatMap((part) => all(file.dom(part), '*').map((node) => Number(node.getAttribute?.('w:id')) || 0));
  const nextId = { value: ids.reduce((max, id) => Math.max(max, id), 0) + 1 };
  for (const part of parts) {
    addAnchors(file.dom(part), part, nextId);
    removeForeignContent(file.dom(part));
  }
  const settings = 'word/settings.xml';
  if (file.has(settings)) {
    const dom = file.readOptional(settings);
    // What cannot be read cannot be cleaned, so it must not reach the renderer.
    if (!dom) file.remove(settings);
    else { removeForeignContent(dom); file.markChanged(settings); }
  }
  return file;
}
