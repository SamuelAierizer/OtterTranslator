/** Headers and footers of printed sheets: text with codes such as `&P` for the page number. */
import type { CanonicalText } from '../../canonical.js';
import { LOOSE_MARKER } from '../../judge.js';
import type { Mark } from '../../types.js';

const CODE = /&(?:"[^"]*"|\d{1,3}|K[0-9A-Fa-f]{6}|K\d\d[+-]\d{3}|[A-JL-Z&]|K)/g;
const SECTION = /(?=&[LCR])/;
/** Codes that a reader sees something for. */
const SHOWN = /^&[PNDTFAZ]$/;

export const sectionsOf = (header: string): string[] => header.split(SECTION);

export function readSection(section: string): CanonicalText {
  const styleMap = new Map<string, any>();
  const object = (literal: string, code: boolean): string => {
    const id = `o${styleMap.size + 1}`;
    styleMap.set(id, { literal, code, kind: 'content' });
    return `[${id}/]`;
  };
  let text = '';
  let at = 0;
  const addText = (plain: string): void => { text += plain.replace(LOOSE_MARKER, (literal) => object(literal, false)); };
  for (const match of section.matchAll(CODE)) {
    addText(section.slice(at, match.index));
    text += match[0] === '&&' ? '&' : object(match[0], true);
    at = match.index + match[0].length;
  }
  addText(section.slice(at));
  return { text, styleMap };
}

export const shownInHeader = (entry: any): string => (entry && (!entry.code || SHOWN.test(entry.literal)) ? entry.literal : '');
export const describeHeader = (entry: any): Mark | null => (!entry ? null : !entry.code ? { kind: 'text', text: entry.literal } : SHOWN.test(entry.literal) ? { kind: 'field', text: entry.literal } : { kind: 'object' });

export function writeSection(text: string, styleMap: Map<string, any>): string {
  return text.split(/(\[o\d+\/\])/).map((piece, i) => (i % 2 ? styleMap.get(piece.slice(1, -2))?.literal ?? '' : piece.replace(/&/g, '&&'))).join('');
}
