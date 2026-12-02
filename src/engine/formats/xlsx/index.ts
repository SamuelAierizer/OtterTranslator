import type { DocumentFormat } from '../format.js';
import { XLSX } from './handler.js';
import { openXlsx } from './open.js';

export const xlsx: DocumentFormat = { ...XLSX, open: openXlsx };
