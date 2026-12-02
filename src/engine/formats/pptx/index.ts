import type { DocumentFormat } from '../format.js';
import { PPTX } from './handler.js';
import { openPptx } from './open.js';

export const pptx: DocumentFormat = { ...PPTX, open: openPptx };
