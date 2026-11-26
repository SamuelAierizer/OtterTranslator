/** Every kind of file that can be translated. A new one is a folder here and a line in the list. */
import { docx } from './docx/index.js';
import { pptx } from './pptx/index.js';
import { xlsx } from './xlsx/index.js';
import type { DocumentFormat, FormatId, OpenedDocument } from './format.js';
import { OoxmlPackage } from './ooxml/package.js';

export type { DocumentFormat, FormatId, FormatInfo, OpenedDocument } from './format.js';

export const FORMATS: readonly DocumentFormat[] = [docx, pptx, xlsx];

export const formatById = (id: string): DocumentFormat => {
  const format = FORMATS.find((item) => item.id === id);
  if (!format) throw new Error(`Unknown format: ${id}`);
  return format;
};

/** The format a file claims to have by its name. */
export const formatOfName = (name: string): DocumentFormat | null => FORMATS.find(({ extension }) => name.toLowerCase().endsWith(extension)) ?? null;

/** The format a file really has, or null when it has none of them or cannot be read. */
export function knownFormat(buffer: Buffer): DocumentFormat | null {
  try {
    const type = new OoxmlPackage(buffer, FORMATS[0], {}, '').mainContentType();
    return FORMATS.find(({ mainContentType }) => mainContentType === type) ?? null;
  } catch { return null; }
}

/** The same; what cannot be told is taken for the first one, whose reader says what is wrong. */
export const detectFormat = (buffer: Buffer): DocumentFormat => knownFormat(buffer) ?? FORMATS[0];

export const openDocument = (buffer: Buffer, format: FormatId = detectFormat(buffer).id): OpenedDocument => formatById(format).open(buffer);
