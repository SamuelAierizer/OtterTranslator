/** Prepares a copy of a document for rendering, with nothing left that would make the renderer open an address or another file. */
import type { Document } from '@xmldom/xmldom';
import { officeRendering } from './office.js';
import { detectFormat } from './index.js';

/** Relationships that leave the package; links are only followed by people. */
function removeForeignRelationships(dom: Document): boolean {
  const foreign = (Array.from(dom.getElementsByTagNameNS('*', 'Relationship')) as any[]).filter((item) => (
    !/\/hyperlink$/.test(item.getAttribute('Type') ?? '') &&
    (item.getAttribute('TargetMode') === 'External' || /^\s*(?:[a-z][a-z0-9+.-]*:|\\\\|\/\/)/i.test(item.getAttribute('Target') ?? ''))));
  for (const item of foreign) item.parentNode.removeChild(item);
  return foreign.length > 0;
}

export function preparePreview(buffer: Buffer): Buffer {
  const format = detectFormat(buffer);
  const adapter = officeRendering[format.id];
  if (!adapter) throw new Error(`Preview rendering is unavailable for ${format.name}.`);
  const file = adapter.prepare(buffer);
  for (const part of file.partNames().filter((name) => /\.rels$/.test(name))) {
    const dom = file.readOptional(part);
    // What cannot be read cannot be cleaned, so it must not reach the renderer.
    if (!dom) file.remove(part);
    else if (removeForeignRelationships(dom)) file.markChanged(part);
  }
  return file.toBuffer();
}
