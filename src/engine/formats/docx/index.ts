import type { DocumentFormat } from '../format.js';
import { DOCX } from './handler.js';
import { openDocx } from './open.js';

export const docx: DocumentFormat = { ...DOCX, open: openDocx };
