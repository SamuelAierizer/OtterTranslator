/** An Open Packaging Conventions file (docx, pptx, xlsx): a zip of XML parts that point at each other. */
import AdmZip from 'adm-zip';
import { DOMParser, XMLSerializer, type Document } from '@xmldom/xmldom';
import { DocumentTooLargeError, MalformedFileError } from '../../errors.js';
import type { FormatInfo } from '../format.js';
import { DEFAULT_LIMITS, type FileLimits } from './limits.js';

/** One entry of a part's relationships file. */
export interface Relation {
  id: string;
  /** The last word of the relationship type: `slideLayout`, `styles`. */
  type: string;
  /** The full name of the target part inside the package. */
  target: string;
}

const CONTENT_TYPES = '[Content_Types].xml';
const textOf = (buffer: Buffer): string => buffer.toString('utf-8');

/** Resolves a relationship target against the part it belongs to. */
export function resolveTarget(from: string, target: string): string {
  const segments = target.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const segment of target.split('/')) {
    if (segment === '..') segments.pop();
    else if (segment && segment !== '.') segments.push(segment);
  }
  return segments.join('/');
}

export class OoxmlPackage {
  /** Name of the main part: `word/document.xml`. Empty when it is to be found from the root relationships. */
  readonly main: string;
  private zip: AdmZip;
  private doms = new Map<string, Document>();
  private texts = new Map<string, string>();
  private changed = new Set<string>();
  private removed = new Set<string>();

  constructor(
    buffer: Buffer,
    readonly format: FormatInfo,
    /** Prefix to namespace, for the readers of this format. */
    readonly namespaces: Record<string, string>,
    main: string,
    private readonly limits: FileLimits = DEFAULT_LIMITS,
  ) {
    try {
      this.zip = new AdmZip(buffer);
      this.zip.getEntries();
    } catch {
      throw this.damage();
    }
    this.checkSize();
    if (!this.has(CONTENT_TYPES) || (main && !this.has(main))) throw this.damage();
    this.main = main;
  }

  /** The error for a file that is not what it says it is. */
  damage(): MalformedFileError {
    return new MalformedFileError(`This file is damaged or is not a ${this.format.name}. Open it in ${this.format.program}, save it again and upload the new copy.`);
  }

  private checkSize(): void {
    const entries = this.zip.getEntries();
    if (entries.length > this.limits.maxEntries) throw new DocumentTooLargeError('The file has too many parts');
    let total = 0;
    for (const { header } of entries) {
      total += header.size;
      if (total > this.limits.maxUncompressedBytes || (header.size > 0 && header.size / Math.max(header.compressedSize, 1) > this.limits.maxRatio)) {
        throw new DocumentTooLargeError('The file is too large once unpacked');
      }
    }
  }

  partNames(): string[] {
    return this.zip.getEntries().map(({ entryName }) => entryName).filter((name) => !this.removed.has(name));
  }

  has(part: string): boolean {
    return !this.removed.has(part) && (this.texts.has(part) || this.zip.getEntry(part) !== null);
  }

  /** The raw text of a part. */
  text(part: string): string {
    const known = this.texts.get(part);
    if (known !== undefined) return known;
    const entry = this.zip.getEntry(part);
    if (!entry || this.removed.has(part)) throw this.damage();
    if (entry.header.size > this.limits.maxPartBytes) throw new DocumentTooLargeError('A part of the file is too large to be read safely');
    const content = textOf(entry.getData());
    this.texts.set(part, content);
    return content;
  }

  /** Replaces the raw text of a part, which then is no longer a tree. */
  setText(part: string, content: string): void {
    this.texts.set(part, content);
    this.doms.delete(part);
    this.changed.add(part);
  }

  private parse(part: string): Document | null {
    if (!this.has(part)) return null;
    const xml = this.text(part);
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw this.damage();
    let invalid = false;
    const dom = new DOMParser({ onError: (level) => { if (level !== 'warning') invalid = true; } }).parseFromString(xml, 'application/xml');
    return invalid || !dom.documentElement ? null : dom;
  }

  /** The tree of a part; the file is damaged when there is none. */
  read(part: string): Document {
    const dom = this.readOptional(part);
    if (!dom) throw this.damage();
    return dom;
  }

  /** The tree of a part, or null when it is missing or cannot be read. */
  readOptional(part: string): Document | null {
    const known = this.doms.get(part);
    if (known) return known;
    const dom = this.parse(part);
    if (dom) this.doms.set(part, dom);
    return dom;
  }

  /** The tree of a part that was read before. */
  dom(part: string): Document {
    const dom = this.doms.get(part);
    if (!dom) throw new Error(`Part not read: ${part}`);
    return dom;
  }

  /** The tree of this part is to be written back. */
  markChanged(part: string): void {
    this.changed.add(part);
  }

  remove(part: string): void {
    this.removed.add(part);
    this.doms.delete(part);
    this.texts.delete(part);
    this.changed.delete(part);
  }

  /** Where the relationships of a part are listed. */
  private relationsPart(part: string): string {
    const slash = part.lastIndexOf('/');
    return `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
  }

  /** Relationships to parts inside the package; links to addresses are left out. */
  relations(part: string): Relation[] {
    const dom = this.readOptional(this.relationsPart(part));
    if (!dom) return [];
    return (Array.from(dom.getElementsByTagNameNS('*', 'Relationship')) as any[])
      .filter((item) => item.getAttribute('TargetMode') !== 'External' && item.getAttribute('Target'))
      .map((item): Relation => ({
        id: item.getAttribute('Id') ?? '',
        type: (item.getAttribute('Type') ?? '').split('/').pop() ?? '',
        target: resolveTarget(part, item.getAttribute('Target')),
      }))
      .filter(({ target }) => this.has(target));
  }

  /** The first part of the given relationship type, or null. */
  related(part: string, type: string): string | null {
    return this.relations(part).find((item) => item.type === type)?.target ?? null;
  }

  /** Content type of the main part, found from the root relationships when this package has no fixed main part. */
  mainContentType(): string | null {
    const main = this.main || this.related('', 'officeDocument');
    const types = this.readOptional(CONTENT_TYPES);
    if (!main || !types) return null;
    const overrides = Array.from(types.getElementsByTagNameNS('*', 'Override')) as any[];
    return overrides.find((item) => (item.getAttribute('PartName') ?? '').replace(/^\//, '') === main)?.getAttribute('ContentType') ?? null;
  }

  toBuffer(): Buffer {
    const serializer = new XMLSerializer();
    for (const part of this.removed) if (this.zip.getEntry(part)) this.zip.deleteFile(part);
    for (const part of this.changed) {
      if (this.removed.has(part)) continue;
      const content = this.texts.has(part) && !this.doms.has(part) ? this.texts.get(part)! : serializer.serializeToString(this.dom(part));
      const data = Buffer.from(content, 'utf-8');
      if (this.zip.getEntry(part)) this.zip.updateFile(part, data);
      else this.zip.addFile(part, data);
    }
    return this.zip.toBuffer();
  }
}
