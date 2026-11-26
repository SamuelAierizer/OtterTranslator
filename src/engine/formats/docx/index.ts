import type { DocumentFormat } from '../format.js';
import { DOCX } from './handler.js';
import { openDocx } from './open.js';
import { prepareDocx } from './preview.js';

export const docx: DocumentFormat = { ...DOCX, open: openDocx, prepareForRendering: prepareDocx };
