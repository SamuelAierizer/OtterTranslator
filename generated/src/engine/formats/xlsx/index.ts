import type { DocumentFormat } from '../format.js';
import { XLSX } from './handler.js';
import { openXlsx } from './open.js';
import { prepareXlsx } from './prepare.js';

export const xlsx: DocumentFormat = { ...XLSX, open: openXlsx, prepareForRendering: prepareXlsx };
