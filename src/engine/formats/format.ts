/** What a kind of file has to bring along to be translated. */
import type { Issue } from '../types.js';
import type { Unit } from '../units.js';
import type { OoxmlPackage } from './ooxml/package.js';

export type FormatId = 'docx' | 'pptx' | 'xlsx' | 'idml';

/** A kind of file, as people and programs call it. */
export interface FormatInfo {
  id: FormatId;
  experimental?: boolean;
  /** With the dot. */
  extension: string;
  mimeType: string;
  /** Content type of the package's main part. */
  mainContentType?: string;
  /** The program people edit it with: "Word". */
  program: string;
  /** "Word document". */
  name: string;
  /** The renderer's filter for it, and what to tell that filter beside the usual. */
  pdfFilter?: string;
  pdfOptions?: Record<string, boolean | string>;
}

/** Follows the writing of translations and takes care of what depends on them as a whole. */
export interface Writing {
  /** Call for each unit after it was written. `translated` unless all of it stayed as it was. */
  written(unit: Unit, translated: boolean): void;
  /** Call once after all units. What a person should look at, by unit where one applies. */
  finish(): Issue[];
}

export interface WritingOptions {
  from: string;
  to: string;
  /** Whether a person wants the remedy for a place. */
  wantsRemedy(target: string): boolean;
}

export interface OpenedDocument {
  /** Every place with something to translate, in reading order. Written from the last to the first. */
  units: Unit[];
  /** Call before the first unit is written. */
  startWriting(options: WritingOptions): Writing;
  toBuffer(): Buffer;
}

export interface DocumentFormat extends FormatInfo {
  open(buffer: Buffer): OpenedDocument;
  /** Makes a copy of the file ready for the renderer; what comes from outside the file is removed for all formats alike. */
  prepareForRendering?(buffer: Buffer): OoxmlPackage;
}
