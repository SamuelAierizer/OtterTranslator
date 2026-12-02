/** Office-specific rendering preparation stays outside the generic text format. */
import type { FormatId } from './format.js';
import type { OoxmlPackage } from './ooxml/package.js';
import { prepareDocx } from './docx/preview.js';
import { PptxHandler } from './pptx/handler.js';
import { prepareXlsx } from './xlsx/prepare.js';
export const officeRendering: Partial<Record<FormatId, {
  filter: string; options?: Record<string, boolean | string>; prepare(buffer: Buffer): OoxmlPackage;
}>> = {
  docx: { filter: 'writer_pdf_Export', prepare: prepareDocx },
  pptx: { filter: 'impress_pdf_Export', options: { ExportHiddenSlides: true }, prepare: buffer => new PptxHandler(buffer) },
  xlsx: { filter: 'calc_pdf_Export', options: { ExportBookmarks: true, PageRange: '1-300' }, prepare: prepareXlsx },
};
