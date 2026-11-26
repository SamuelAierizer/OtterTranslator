/**
 * Finds text that became too long for its cell. Rows of wrapped text are free to grow again. Columns
 * keep their width, which is part of the layout: where text would be cut off it is reported, and
 * the column made wider when a person decides so. Widths are estimated. Units: points.
 */
import type { Issue } from '../../types.js';
import type { Unit } from '../../units.js';
import { LineCounter, textWidth } from '../text-metrics.js';
import { childByLocalName, elements } from '../xml.js';
import type { LoadedSheet, Workbook } from './open.js';
import { columnLetters, columnNumber, type Cell, type Sheet } from './sheet.js';
import type { Tag } from './scan.js';

/** The usual fonts of workbooks are narrower than the one widths are known of. */
const FONT = 0.92;
const LINE_HEIGHT = 1.25;
const STANDARD_WIDTH = 9.14;
const STANDARD_HEIGHT = 15;
const WIDEST = 80;
const TOLERANCE = 1.05;

const toPoints = (width: number): number => (width * 7 + 5) * 0.75;
const toWidth = (points: number): number => (points / 0.75 - 5) / 7;

interface Look { size: number; wraps: boolean; shrinks: boolean }
interface Merge { top: number; left: number; bottom: number; right: number }
interface Column { min: number; max: number; width: number; tag: Tag }

function looksOf(styles: any): Look[] {
  const root = styles?.documentElement;
  const fonts = elements(childByLocalName(root, 'fonts')).map((font) => Number(childByLocalName(font, 'sz')?.getAttribute('val')) || 11);
  return elements(childByLocalName(root, 'cellXfs')).map((xf) => {
    const alignment = childByLocalName(xf, 'alignment');
    return { size: fonts[Number(xf.getAttribute('fontId')) || 0] ?? 11, wraps: alignment?.getAttribute('wrapText') === '1', shrinks: alignment?.getAttribute('shrinkToFit') === '1' };
  });
}

/** The widths of one sheet. */
export class Layout {
  private columns: Column[];
  private standard: number;
  private merges: Merge[];

  constructor(readonly sheet: Sheet) {
    this.columns = sheet.tagsOf('col').map((tag) => ({ min: Number(tag.get('min')), max: Number(tag.get('max')), width: Number(tag.get('width')) || 0, tag }));
    this.standard = Number(sheet.tagsOf('sheetFormatPr')[0]?.get('defaultColWidth')) || STANDARD_WIDTH;
    this.merges = sheet.tagsOf('mergeCell').flatMap((tag) => {
      const match = tag.get('ref')?.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/);
      return match ? [{ left: columnNumber(match[1]), top: Number(match[2]), right: columnNumber(match[3]), bottom: Number(match[4]) }] : [];
    });
  }

  width(column: number): number {
    return this.columns.find(({ min, max }) => column >= min && column <= max)?.width ?? this.standard;
  }

  mergeAt({ row, column }: Cell): Merge | null {
    return this.merges.find(({ top, left }) => top === row && left === column) ?? null;
  }

  points(from: number, to: number): number {
    let sum = 0;
    for (let column = from; column <= to; column++) sum += toPoints(this.width(column));
    return sum;
  }

  /** The room for text on one line: over empty cells to the right, too. */
  room(cell: Cell): number {
    const next = (this.sheet.filled.get(cell.row) ?? []).filter((column) => column > cell.column);
    return next.length ? this.points(cell.column, Math.min(...next) - 1) : Infinity;
  }

  /** Height of the row as stated, or null when the program measures it. */
  height(row: number): number | null {
    const height = this.sheet.rows.get(row)?.get('ht');
    return height ? Number(height) : null;
  }

  /** Gives columns another width. */
  widen(wanted: Map<number, number>): void {
    const { sheet } = this;
    const list: Array<{ min: number; max: number; text: string }> = this.columns.map(({ min, max, tag }) => ({ min, max, text: tag.source }));
    for (const [column, width] of wanted) {
      const attributes = (text: string, min: number, max: number): string => text.replace(/(\smin=)("[^"]*"|'[^']*')/, `$1"${min}"`).replace(/(\smax=)("[^"]*"|'[^']*')/, `$1"${max}"`);
      const at = list.findIndex(({ min, max }) => column >= min && column <= max);
      const old = list[at];
      const prefix = sheet.tagsOf('sheetData')[0]?.prefix ?? '';
      const source = old?.text ?? `<${prefix}col min="${column}" max="${column}" width="0"/>`;
      const wide = attributes(source, column, column).replace(/\s(?:customWidth|bestFit|hidden)=(?:"[^"]*"|'[^']*')/g, '').replace(/(\swidth=)("[^"]*"|'[^']*')/, `$1"${width}"`).replace(/\s*\/?>$/, ' customWidth="1"/>');
      const parts = [
        ...(old && old.min < column ? [{ min: old.min, max: column - 1, text: attributes(source, old.min, column - 1) }] : []),
        { min: column, max: column, text: wide },
        ...(old && old.max > column ? [{ min: column + 1, max: old.max, text: attributes(source, column + 1, old.max) }] : []),
      ];
      if (old) list.splice(at, 1, ...parts); else list.push(...parts);
    }
    const text = list.sort((a, b) => a.min - b.min).map((item) => item.text).join('');
    const [cols] = sheet.tagsOf('cols');
    const [data] = sheet.tagsOf('sheetData');
    if (cols) {
      const end = sheet.xml.indexOf(`</${cols.prefix}cols`, cols.end);
      if (end >= 0) sheet.replace({ start: cols.end, end }, text);
    } else if (data) sheet.replace({ start: data.start, end: data.start }, `<${data.prefix}cols>${text}</${data.prefix}cols>`);
  }
}

export class Widths {
  private looks: Look[];

  constructor(private workbook: Workbook) {
    const part = workbook.file.related(workbook.file.main, 'styles');
    this.looks = looksOf(part ? workbook.file.readOptional(part) : null);
  }

  private look(cell: Cell): Look {
    return this.looks[cell.style] ?? { size: 11, wraps: false, shrinks: false };
  }

  /** Call after all text is in place. */
  adjust(wantsRemedy: (target: string) => boolean): Issue[] {
    const byIndex = new Map<number, Unit>();
    const byInline = new Map<Cell, Unit>();
    for (const [unit, { cell }] of this.workbook.cells) if (cell.index !== null) byIndex.set(cell.index, unit); else byInline.set(cell, unit);
    return this.workbook.sheets.flatMap((loaded) => (loaded.sheet ? this.adjustSheet(loaded, (cell) => (cell.index !== null ? byIndex.get(cell.index) : byInline.get(cell)), wantsRemedy) : []));
  }

  private adjustSheet({ sheet, part, name }: LoadedSheet, unitOf: (cell: Cell) => Unit | undefined, wantsRemedy: (target: string) => boolean): Issue[] {
    const layout = new Layout(sheet!);
    const issues: Issue[] = [];
    const tight = new Map<number, { unit: Unit; source: string; cells: number; need: number }>();
    const grown = new Set<number>();
    for (const cell of sheet!.cells) {
      const unit = unitOf(cell);
      const text = unit && this.workbook.texts.get(unit);
      if (!unit || !text || cell.formula) continue;
      const after = text.after();
      if (after === text.before) continue;
      const { size, wraps, shrinks } = this.look(cell);
      if (shrinks) continue;
      const merge = layout.mergeAt(cell);
      const own = merge ? layout.points(merge.left, merge.right) : layout.points(cell.column, cell.column);
      if (wraps || /\n/.test(after)) {
        const lines = (value: string): number => value.split('\n').reduce((sum, line) => { const counter = new LineCounter(Math.max(10, own - 4)); counter.add(line, size * FONT); return sum + counter.lines; }, 0);
        const [was, is] = [lines(text.before), lines(after)];
        if (is <= was) continue;
        const need = is * size * LINE_HEIGHT;
        if (merge) {
          let room = 0;
          for (let row = merge.top; row <= merge.bottom; row++) room += layout.height(row) ?? STANDARD_HEIGHT;
          if (need > room * TOLERANCE) issues.push({ code: 'may-overflow', blockId: (unit.original ?? unit).blockId, partName: part, source: text.before.slice(0, 200), detail: `The longer text may not fit the merged cells at ${cell.address} of sheet “${name}”, which do not grow by themselves.` });
          continue;
        }
        const height = layout.height(cell.row);
        const row = sheet!.rows.get(cell.row);
        if (height === null || need <= height * TOLERANCE || !row || grown.has(cell.row)) continue;
        grown.add(cell.row);
        const fixed = row.get('customHeight') === '1';
        // Without a height the program measures the row when it opens the file.
        row.set('ht', null);
        row.set('customHeight', null);
        if (fixed) issues.push({ code: 'box-grown', blockId: (unit.original ?? unit).blockId, partName: part, source: text.before.slice(0, 200), detail: `Row ${cell.row} of sheet “${name}” had a fixed height and may grow now, so that the longer text fits.` });
        continue;
      }
      const room = merge ? own : layout.room(cell);
      const [was, need] = [text.before, after].map((value) => textWidth(value) * size * FONT + 4);
      if (need <= room * TOLERANCE || need <= was || was > room * TOLERANCE) continue;
      if (merge) {
        issues.push({ code: 'may-overflow', blockId: (unit.original ?? unit).blockId, partName: part, source: text.before.slice(0, 200), detail: `The longer text may not fit the merged cells at ${cell.address} of sheet “${name}”.` });
        continue;
      }
      const known = tight.get(cell.column);
      // Only what does not flow over empty cells has to fit the column itself.
      const missing = need - room + own;
      if (known) { known.cells++; known.need = Math.max(known.need, missing); } else tight.set(cell.column, { unit, source: text.before, cells: 1, need: missing });
    }
    const wanted = new Map<number, number>();
    for (const [column, { unit, source, cells, need }] of [...tight].sort((a, b) => a[0] - b[0])) {
      const letters = columnLetters(column);
      const target = `${part}!${letters}`;
      const applied = wantsRemedy(target);
      if (applied) wanted.set(column, Math.min(WIDEST, Math.max(layout.width(column), Math.ceil(toWidth(need) + 1))));
      const where = `column ${letters} of sheet “${name}”`;
      issues.push({
        code: applied ? 'box-grown' : 'may-overflow', blockId: (unit.original ?? unit).blockId, partName: part, source: source.slice(0, 200), target, remedy: 'widen-column', applied,
        detail: applied ? `${where[0].toUpperCase()}${where.slice(1)} was made wider so that the longer text fits.` : `Longer text may be cut off in ${where} (${cells} ${cells === 1 ? 'cell' : 'cells'}).`,
      });
    }
    if (wanted.size) layout.widen(wanted);
    return issues;
  }
}
