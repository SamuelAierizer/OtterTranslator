import { MalformedFileError } from '../../errors.js';
import { A_NAMESPACE } from '../drawingml/paragraph.js';
import type { FormatInfo } from '../format.js';
import { strict, type FileLimits } from '../ooxml/limits.js';
import { OoxmlPackage, type Relation } from '../ooxml/package.js';
import { allByLocalName } from '../xml.js';
import { S_NAMESPACE } from './rich-text.js';

const R_NAMESPACE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const S_STRICT = 'http://purl.oclc.org/ooxml/spreadsheetml/main';

export const XLSX: FormatInfo = {
  id: 'xlsx',
  extension: '.xlsx',
  mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  mainContentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
  program: 'Excel',
  name: 'Excel workbook',
  pdfFilter: 'calc_pdf_Export',
  // Bookmarks tell where each sheet begins. Nobody reads more pages than this in a preview.
  pdfOptions: { ExportBookmarks: true, PageRange: '1-300' },
};

export interface SheetInfo {
  name: string;
  /** From 1, in the order of the workbook. */
  number: number;
  part: string;
  /** Whether it has cells; the others show one chart. */
  hasCells: boolean;
  /** The element in the workbook that names it. */
  element: any;
  relations: Relation[];
}

export class XlsxHandler extends OoxmlPackage {
  constructor(buffer: Buffer, limits?: FileLimits) {
    super(buffer, XLSX, { a: A_NAMESPACE }, 'xl/workbook.xml', limits);
  }

  /** Reads the workbook and finds its sheets. */
  load(): SheetInfo[] {
    const root = this.read(this.main).documentElement as any;
    if (root.localName !== 'workbook' || root.namespaceURI !== S_NAMESPACE) {
      throw root.namespaceURI === S_STRICT ? new MalformedFileError(strict(XLSX)) : this.damage();
    }
    const relations = new Map(this.relations(this.main).map((relation) => [relation.id, relation]));
    return allByLocalName(root, 'sheet').flatMap((element, index): SheetInfo[] => {
      const relation = relations.get(element.getAttributeNS(R_NAMESPACE, 'id') ?? '');
      return relation ? [{ name: element.getAttribute('name') ?? '', number: index + 1, part: relation.target, hasCells: relation.type === 'worksheet', element, relations: this.relations(relation.target) }] : [];
    });
  }

  damaged(): MalformedFileError {
    return this.damage();
  }
}
