/** One sheet: the cells that hold text or formulas, and the other places that name or show text. */
import { applyEdits, decode, scan, type Edit, type Tag } from './scan.js';

export interface Span { start: number; end: number; text: string }

export interface Cell {
  address: string;
  row: number;
  column: number;
  type: string;
  style: number;
  /** Of a shared text. */
  index: number | null;
  /** The whole `<is>` element. */
  inline: Span | null;
  formula: Span | null;
  value: Span | null;
}

const LETTERS = /^([A-Z]{1,3})(\d{1,7})$/;
export const columnNumber = (letters: string): number => [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
export function columnLetters(column: number): string {
  let letters = '';
  for (let rest = column; rest > 0; rest = Math.floor((rest - 1) / 26)) letters = String.fromCharCode(65 + (rest - 1) % 26) + letters;
  return letters;
}

const FORMULAS = new Set(['f', 'formula', 'formula1', 'formula2']);
const HEADERS = new Set(['oddHeader', 'evenHeader', 'firstHeader', 'oddFooter', 'evenFooter', 'firstFooter']);
const TAGS = new Set(['hyperlink', 'dataValidation', 'cfRule', 'filter', 'customFilter', 'mergeCell', 'col', 'cols', 'sheetFormatPr', 'sheetData']);

export class Sheet {
  readonly cells: Cell[] = [];
  /** Columns with any content, by row. */
  readonly filled = new Map<number, number[]>();
  readonly rows = new Map<number, Tag>();
  /** Tags that may be changed, by name. */
  readonly tags = new Map<string, Tag[]>();
  /** Formulas outside cells. */
  readonly formulas: Span[] = [];
  readonly headers: Array<Span & { name: string }> = [];
  private edits: Edit[] = [];

  /** Throws when the XML is damaged. */
  constructor(readonly xml: string) {
    let cell: Cell | null = null;
    let filled = false;
    let row = 0;
    let column = 0;
    let depthInline = -1;
    let from = 0;
    const span = (start: number, end: number): Span => ({ start, end, text: decode(xml.slice(start, end)) });
    const finishCell = (): void => {
      if (!cell) return;
      if (filled) { const list = this.filled.get(cell.row); if (list) list.push(cell.column); else this.filled.set(cell.row, [cell.column]); }
      if (cell.type === 's' && cell.value) cell.index = /^\d{1,9}$/.test(cell.value.text.trim()) ? Number(cell.value.text) : null;
      if (cell.index !== null || cell.inline || cell.formula) this.cells.push(cell);
      cell = null;
    };
    scan(xml, (tag) => {
      const { name } = tag;
      if (!tag.closing) {
        if (name === 'row' && depthInline < 0) {
          row = Number(tag.get('r')) || row + 1;
          column = 0;
          this.rows.set(row, tag);
        } else if (name === 'c' && depthInline < 0) {
          const match = tag.get('r')?.match(LETTERS);
          column = match ? columnNumber(match[1]) : column + 1;
          filled = false;
          cell = { address: `${columnLetters(column)}${row}`, row, column, type: tag.get('t') ?? 'n', style: Number(tag.get('s')) || 0, index: null, inline: null, formula: null, value: null };
          if (tag.selfClosing) finishCell();
        } else if (name === 'is') { depthInline = tag.start; filled = true; }
        else if (TAGS.has(name)) { const list = this.tags.get(name); if (list) list.push(tag); else this.tags.set(name, [tag]); }
        from = tag.end;
        return;
      }
      if (name === 'c') finishCell();
      else if (name === 'is' && cell) { cell.inline = { start: depthInline, end: tag.end, text: xml.slice(depthInline, tag.end) }; depthInline = -1; }
      else if (name === 'v' && cell && depthInline < 0) { cell.value = span(from, tag.start); filled = true; }
      else if (FORMULAS.has(name) && from <= tag.start && !xml.slice(from, tag.start).includes('<')) {
        const found = span(from, tag.start);
        if (!found.text) return;
        if (cell && name === 'f') { cell.formula = found; filled = true; } else this.formulas.push(found);
      } else if (HEADERS.has(name)) this.headers.push({ ...span(from, tag.start), name });
    });
  }

  tagsOf(name: string): Tag[] { return this.tags.get(name) ?? []; }

  replace({ start, end }: { start: number; end: number }, text: string): void {
    this.edits.push({ start, end, text });
  }

  /** The XML with all changes, or null when there are none. */
  changed(): string | null {
    const tags = [...this.tags.values()].flat().concat([...this.rows.values()]).flatMap((tag) => tag.edit ?? []);
    const edits = [...this.edits, ...tags];
    return edits.length ? applyEdits(this.xml, edits) : null;
  }
}
