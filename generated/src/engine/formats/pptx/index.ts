import type { DocumentFormat } from '../format.js';
import { PPTX, PptxHandler } from './handler.js';
import { openPptx } from './open.js';

export const pptx: DocumentFormat = { ...PPTX, open: openPptx, prepareForRendering: (buffer) => new PptxHandler(buffer) };
