import AdmZip from 'adm-zip';
import { DOMParser, XMLSerializer, type Document } from '@xmldom/xmldom';
import { MalformedFileError, DocumentTooLargeError } from '../../errors.js';
import { limitsFromEnv, type FileLimits } from '../ooxml/limits.js';

export const IDML_MIME = 'application/vnd.adobe.indesign-idml-package';
const invalid = () => new MalformedFileError('This IDML package is damaged or contains unsafe references. Export a new IDML copy from InDesign.');

/** An IDML archive is not an Office Open Packaging Conventions document. */
export class IdmlPackage {
  private zip: AdmZip;
  private documents = new Map<string, Document>();
  private changed = new Set<string>();
  readonly stories: string[];
  readonly xmlParts: string[];

  constructor(private original: Buffer, private limits: FileLimits = limitsFromEnv()) {
    try { this.zip = new AdmZip(original); } catch { throw invalid(); }
    const entries = this.zip.getEntries();
    const names = new Set<string>();
    let total = 0;
    if (entries.length > limits.maxEntries) throw new DocumentTooLargeError('The file has too many parts');
    for (const entry of entries) {
      const name = entry.entryName;
      if (names.has(name) || !name || (/[\\:]/.test(name) || name.includes(String.fromCharCode(0))) || name.startsWith('/') || name.split('/').some((part) => part === '..' || part === '.')) throw invalid();
      names.add(name);
      total += entry.header.size;
      if (total > limits.maxUncompressedBytes || entry.header.size / Math.max(1, entry.header.compressedSize) > limits.maxRatio) throw new DocumentTooLargeError('The file is too large once unpacked');
      if (/\.xml$/i.test(name) && entry.header.size > limits.maxPartBytes) throw new DocumentTooLargeError('An XML part is too large');
    }
    const mime = this.zip.getEntry('mimetype');
    if (!mime || mime.header.size > 128 || mime.getData().toString('utf8').trim() !== IDML_MIME) throw invalid();
    const map = this.read('designmap.xml');
    if (map.documentElement?.localName !== 'Document') throw invalid();
    this.stories = [];
    for (const element of Array.from(map.getElementsByTagName('*'))) {
      const source = element.getAttribute('src');
      if (!source) continue;
      if (!names.has(source) || source.startsWith('/') || source.split('/').includes('..')) throw invalid();
      if (element.localName === 'Story' && !this.stories.includes(source)) this.stories.push(source);
    }
    this.xmlParts = [...names].filter((name) => /\.xml$/i.test(name));
    // Reject malformed or entity-bearing XML before any text reaches a provider.
    for (const name of this.xmlParts) {
      const dom = this.read(name);
      for (const element of Array.from(dom.getElementsByTagName('*'))) {
        const source = element.getAttribute('src');
        if (source && element.namespaceURI === 'http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging' && !names.has(source)) throw invalid();
      }
    }
    // Orphan stories must not silently disappear from the translation.
    for (const name of names) if (/^Stories\/.*\.xml$/.test(name) && !this.stories.includes(name)) this.stories.push(name);
  }

  read(name: string): Document {
    const existing = this.documents.get(name);
    if (existing) return existing;
    const entry = this.zip.getEntry(name);
    if (!entry || entry.header.size > this.limits.maxPartBytes) throw invalid();
    const data = entry.getData();
    if (data.length !== entry.header.size) throw invalid();
    const xml = data.toString('utf8');
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw invalid();
    let failed = false;
    let dom: Document;
    try { dom = new DOMParser({ onError: () => { failed = true; } }).parseFromString(xml, 'application/xml'); } catch { throw invalid(); }
    if (failed || !dom.documentElement) throw invalid();
    this.documents.set(name, dom);
    return dom;
  }

  markChanged(name: string): void { this.changed.add(name); }
  toBuffer(): Buffer {
    if (!this.changed.size) return this.original;
    const serializer = new XMLSerializer();
    for (const name of this.changed) this.zip.updateFile(name, Buffer.from(serializer.serializeToString(this.read(name))));
    const output = new AdmZip(undefined, { noSort: true });
    output.addFile('mimetype', Buffer.from(IDML_MIME));
    output.getEntry('mimetype')!.header.method = 0;
    for (const entry of this.zip.getEntries()) {
      if (entry.entryName === 'mimetype') continue;
      output.addFile(entry.entryName, entry.getData(), entry.comment, entry.attr);
    }
    return output.toBuffer();
  }
}
