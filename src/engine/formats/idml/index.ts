import { createHash } from 'node:crypto';
import type { DocumentFormat } from '../format.js';
import type { Issue } from '../../types.js';
import { IdmlPackage, IDML_MIME } from './package.js';
import { paragraphUnit } from './paragraph.js';

export const idml: DocumentFormat = {
  id: 'idml', extension: '.idml', mimeType: IDML_MIME, experimental: true,
  program: 'InDesign', name: 'InDesign interchange document',
  open(buffer) {
    const file = new IdmlPackage(buffer);
    const revision = createHash('sha256').update(buffer).digest('hex').slice(0, 16);
    const issues: Issue[] = [{ code: 'may-overflow', blockId: 'designmap.xml', partName: 'designmap.xml', source: '', detail: 'Experimental IDML: native layout, overset text, fonts, links and generated references require review in InDesign.' }];
    const units = file.stories.flatMap((partName) => {
      const dom = file.read(partName);
      const covered = new Set<unknown>();
      const paragraphs = Array.from(dom.getElementsByTagName('ParagraphStyleRange'));
      const result = paragraphs.map((paragraph, index) => paragraphUnit(paragraph, `${partName}:paragraph:${index}:${revision}`, partName, issues, () => file.markChanged(partName), covered));
      for (const [index, node] of Array.from(dom.getElementsByTagName('Content')).entries()) {
        if (!covered.has(node) && node.textContent?.trim()) issues.push({ code: 'skipped-text', blockId: `${partName}:content:${index}:${revision}`, partName, source: node.textContent.slice(0, 200), detail: 'Text outside supported IDML paragraph content was preserved without translation.' });
      }
      return result.filter((unit) => unit.segments.length);
    });
    for (const partName of file.xmlParts.filter((name) => !file.stories.includes(name))) {
      for (const [index, node] of Array.from(file.read(partName).getElementsByTagName('Content')).entries()) {
        if (node.textContent?.trim()) issues.push({ code: 'skipped-text', blockId: `${partName}:content:${index}:${revision}`, partName, source: node.textContent.slice(0, 200), detail: 'Text outside an IDML story was preserved without translation.' });
      }
    }
    for (const partName of file.xmlParts) {
      const artwork = Array.from(file.read(partName).getElementsByTagName('*')).filter(node => ['Image', 'EPS', 'PDF', 'ImportedPage'].includes(node.localName ?? ''));
      for (const [index, node] of artwork.entries()) issues.push({ code: 'skipped-text', blockId: `${partName}:artwork:${index}:${revision}`, partName, source: '', detail: `Any text inside this ${node.localName} artwork asset is preserved as artwork and is not translated.` });
    }
    return { units, startWriting: () => ({ written() {}, finish: () => issues }), toBuffer: () => file.toBuffer() };
  },
};
