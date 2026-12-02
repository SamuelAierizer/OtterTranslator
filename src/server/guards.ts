import AdmZip from 'adm-zip';
import { availableFormats, formatOfName, knownFormat, type DocumentFormat } from '../engine/formats/index.js';

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

/** The kinds of files that can be translated, as a sentence: "Word (.docx), PowerPoint (.pptx) or Excel (.xlsx)". */
export const supportedFormats = (experimentalIdml?: boolean): string => {
  const parts = availableFormats(experimentalIdml).map(({ program, extension }) => `${program} (${extension})`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} or ${parts[parts.length - 1]}` : parts[0];
};

/**
 * Checks what was uploaded by what it is, not by what it is called. Throws with a message for the person.
 * @returns the kind of file it is
 */
export function validateUpload(buffer: Buffer, filename: string, experimentalIdml?: boolean): DocumentFormat {
  const named = formatOfName(filename);
  if (named?.experimental && !availableFormats(experimentalIdml).includes(named)) throw new Error('Experimental IDML translation is disabled on this server.');
  if (filename.toLowerCase().endsWith('.indd')) throw new Error('Export an IDML copy from desktop InDesign first, then upload that IDML file. Native INDD conversion is unavailable.');
  if (!named) throw new Error(`Choose a file made with ${supportedFormats(experimentalIdml)}.`);
  if (buffer.length < 4 || !buffer.subarray(0, 4).equals(ZIP_MAGIC)) throw new Error(`This is not a ${named.name}. Open it in ${named.program}, save it again and upload that copy.`);
  const real = knownFormat(buffer);
  if (!real) throw new Error(`This file cannot be read as a ${named.name}. Open it in ${named.program}, save it again and upload that copy.`);
  if (real.id !== named.id) throw new Error(`This is a ${real.name} with the wrong ending. Rename it to end with ${real.extension}.`);
  if (real.id !== 'idml' && new AdmZip(buffer).getEntry(`${real.id === 'docx' ? 'word' : real.id === 'pptx' ? 'ppt' : 'xl'}/vbaProject.bin`)) throw new Error('Files with macros are not translated. Save a copy without macros.');
  return real;
}
