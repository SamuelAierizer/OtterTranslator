import type { Document } from '@xmldom/xmldom';
import { MalformedFileError } from '../../errors.js';
import type { FormatInfo } from '../format.js';
import { strict, type FileLimits } from '../ooxml/limits.js';
import { OoxmlPackage } from '../ooxml/package.js';

const W_NAMESPACE = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const STRICT_NAMESPACE = 'http://purl.oclc.org/ooxml/wordprocessingml/main';

/** Parts made of paragraphs, by the last word of their relationship type. */
const PARAGRAPH_PARTS = new Set(['header', 'footer', 'footnotes', 'endnotes', 'comments']);

export const DOCX: FormatInfo = {
  id: 'docx',
  extension: '.docx',
  mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  mainContentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
  program: 'Word',
  name: 'Word document',
  pdfFilter: 'writer_pdf_Export',
};

export class DocxHandler extends OoxmlPackage {
  constructor(buffer: Buffer, limits?: FileLimits) {
    super(buffer, DOCX, { w: W_NAMESPACE }, 'word/document.xml', limits);
  }

  /**
   * Read every part made of paragraphs.
   * @returns their names, the main document first
   */
  load(): string[] {
    const related = this.relations(this.main).filter(({ type }) => PARAGRAPH_PARTS.has(type)).map(({ target }) => target);
    // Files without relationships exist, so the standard names count too.
    const standard = this.partNames().filter((name) => /^word\/(?:(?:header|footer)\d+|footnotes|endnotes)\.xml$/.test(name));
    const parts = [...new Set([this.main, ...related, ...standard])];
    for (const part of parts) {
      const root = this.read(part).documentElement!;
      if (part === this.main && (root.localName !== 'document' || root.namespaceURI !== W_NAMESPACE)) {
        throw root.namespaceURI === STRICT_NAMESPACE ? new MalformedFileError(strict(DOCX)) : this.damage();
      }
      this.markChanged(part);
    }
    return parts;
  }

  getDOM(part: string): Document {
    return this.dom(part);
  }
}
