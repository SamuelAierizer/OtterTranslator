import { MalformedFileError } from '../../errors.js';
import { A_NAMESPACE } from '../drawingml/paragraph.js';
import type { FormatInfo } from '../format.js';
import { strict, type FileLimits } from '../ooxml/limits.js';
import { OoxmlPackage, type Relation } from '../ooxml/package.js';
import { all, number } from '../xml.js';

const P_NAMESPACE = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const P_STRICT = 'http://purl.oclc.org/ooxml/presentationml/main';
const R_NAMESPACE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export const PPTX: FormatInfo = {
  id: 'pptx',
  extension: '.pptx',
  mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  mainContentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml',
  program: 'PowerPoint',
  name: 'PowerPoint presentation',
  pdfFilter: 'impress_pdf_Export',
  // So that slides have the same numbers in the preview.
  pdfOptions: { ExportHiddenSlides: true },
};

export interface Slide {
  part: string;
  /** From 1, in the order of the presentation. */
  number: number;
  relations: Relation[];
  layout: string | null;
  master: string | null;
}

export class PptxHandler extends OoxmlPackage {
  /** The masters of layouts, each looked up once. */
  private masters = new Map<string, string | null>();

  constructor(buffer: Buffer, limits?: FileLimits) {
    super(buffer, PPTX, { a: A_NAMESPACE, p: P_NAMESPACE, r: R_NAMESPACE }, 'ppt/presentation.xml', limits);
  }

  /** Reads the presentation and its slides. */
  load(): Slide[] {
    const root = this.read(this.main).documentElement as any;
    if (root.localName !== 'presentation' || root.namespaceURI !== P_NAMESPACE) {
      throw root.namespaceURI === P_STRICT ? new MalformedFileError(strict(PPTX)) : this.damage();
    }
    const targets = new Map(this.relations(this.main).map(({ id, target }) => [id, target]));
    const parts = all(root, 'p:sldId').flatMap((item) => targets.get(item.getAttribute('r:id')) ?? []);
    return parts.map((part, index): Slide => {
      this.read(part);
      const relations = this.relations(part);
      const layout = relations.find(({ type }) => type === 'slideLayout')?.target ?? null;
      return { part, number: index + 1, relations, layout, master: layout && this.masterOf(layout) };
    });
  }

  private masterOf(layout: string): string | null {
    if (!this.masters.has(layout)) this.masters.set(layout, this.related(layout, 'slideMaster'));
    return this.masters.get(layout)!;
  }

  /** Width and height of the slides, in EMU. */
  slideSize(): { width: number; height: number } {
    const size = all(this.read(this.main), 'p:sldSz')[0];
    return { width: number(size, 'cx') ?? 12_192_000, height: number(size, 'cy') ?? 6_858_000 };
  }
}
