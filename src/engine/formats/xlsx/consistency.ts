/**
 * In a workbook text is also logic: formulas, lists, filters, tables and pivot tables refer to the
 * text of cells and to names of sheets. Call after all text is in place; everything that refers to
 * a text or name gets the new one, if and only if it is exactly the old one.
 */
import { allByLocalName, childByLocalName, elements } from '../xml.js';
import type { Issue } from '../../types.js';
import { isWorthTranslating } from '../../worth.js';
import { comparedTexts, listItems, mapFormula, type FormulaNames } from './formula.js';
import type { LoadedSheet, Workbook } from './open.js';
import { plainText } from './rich-text.js';
import { encode } from './scan.js';
import { columnNumber } from './sheet.js';

const LONGEST_NAME = 31;

/** A name that programs accept, as close to the wanted one as possible; '' when nothing is left. */
export function validSheetName(wanted: string, taken: Set<string>): string {
  const cut = (name: string, length: number): string => {
    if (name.length <= length) return name;
    const short = name.slice(0, length + 1);
    return (short.lastIndexOf(' ') > length / 2 ? short.slice(0, short.lastIndexOf(' ')) : short.slice(0, length)).trimEnd();
  };
  // eslint-disable-next-line no-control-regex -- Reject control characters in Office and download names.
  const clean = wanted.replace(/[[\]:*?/\\\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '').trim();
  const base = cut(clean, LONGEST_NAME);
  if (!base) return '';
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${cut(clean, LONGEST_NAME - 1 - String(i).length)} ${i}`;
    if (!taken.has(name.toLowerCase()) && !/^history$/i.test(name)) return name;
  }
}

/** Line breaks in headings are written out. */
const heading = (text: string): string => text.replace(/\r\n?|\n/g, '_x000a_');
const unheading = (text: string): string => text.replace(/_x000[da]_/gi, '\n').replace(/\n\n/g, '\n');

export class Consistency {
  private words = new Map<string, string>();
  /** The same without regard to capitals, as formulas compare. */
  private anyCase = new Map<string, string>();
  private names: FormulaNames;
  private columns = new Map<string, Map<string, string>>();
  private sheetNames = new Map<string, string>();

  constructor(private workbook: Workbook) {
    this.names = {
      sheet: (name) => this.sheetNames.get(name.toLowerCase()) ?? name,
      column: (table, column) => this.columns.get(table.toLowerCase())?.get(unheading(column).toLowerCase()) ?? column,
      text: (text) => this.words.get(text) ?? this.anyCase.get(text.toLowerCase()) ?? text,
    };
  }

  /** Returns what a person should look at. */
  apply(): Issue[] {
    // Headings first: making them different changes cell texts.
    this.readTables();
    for (const [text, translated] of this.workbook.literals) if (translated !== text) this.words.set(text, translated);
    for (const { before, after } of this.workbook.texts.values()) {
      const now = after();
      if (now !== before) this.words.set(before, now);
    }
    for (const [text, translated] of this.words) if (!this.anyCase.has(text.toLowerCase())) this.anyCase.set(text.toLowerCase(), translated);
    this.nameSheets();
    for (const loaded of this.workbook.sheets) if (loaded.sheet) this.adjustSheet(loaded);
    this.adjustWorkbook();
    this.adjustParts();
    return this.doubtful();
  }

  /** Formulas that look for a part of a text cannot follow. */
  private doubtful(): Issue[] {
    const before = [...this.workbook.texts.values()].map((text) => text.before.toLowerCase());
    const issues = new Map<string, Issue>();
    for (const { sheet, name, part } of this.workbook.sheets) {
      for (const { formula, address } of sheet?.cells ?? []) {
        for (const text of formula ? comparedTexts(formula.text) : []) {
          const stem = text.replace(/[*?~]/g, '').trim().toLowerCase();
          if (issues.has(text) || issues.size >= 50 || this.names.text(text) !== text || !isWorthTranslating(stem) || !before.some((known) => known.includes(stem))) continue;
          issues.set(text, { code: 'skipped-text', blockId: part, partName: part, source: text.slice(0, 200), detail: `A formula (${name}!${address}) looks for “${text}” in cells that were translated. Check that it still finds what it should.` });
        }
      }
    }
    return [...issues.values()];
  }

  private set(node: any, attribute: string, value: string, part: string): void {
    if (node.getAttribute(attribute) === value) return;
    node.setAttribute(attribute, value);
    this.workbook.file.markChanged(part);
  }

  /** An attribute that repeats the text of a cell. */
  private follow(node: any, attribute: string, part: string): void {
    const now = this.words.get(node.getAttribute(attribute) ?? '');
    if (now !== undefined) this.set(node, attribute, now, part);
  }

  private followFormula(node: any, part: string): void {
    const before: string = node.textContent;
    const now = mapFormula(before, this.names);
    if (now === before) return;
    node.textContent = now;
    this.workbook.file.markChanged(part);
  }

  private tablesOf({ relations }: LoadedSheet): Array<{ part: string; table: any }> {
    return relations.filter(({ type, target }) => type === 'table' && this.workbook.file.readOptional(target)).map(({ target }) => ({ part: target, table: this.workbook.file.dom(target).documentElement }));
  }

  /** The headings of a table are the text of its first cells. */
  private readTables(): void {
    const { file, strings, inline, stringsPart } = this.workbook;
    for (const loaded of this.workbook.sheets) {
      if (!loaded.sheet) continue;
      for (const { part, table } of this.tablesOf(loaded)) {
        const columns = allByLocalName(table, 'tableColumn');
        const corner = (table.getAttribute('ref') ?? '').match(/^\$?([A-Z]{1,3})\$?(\d+)/);
        const renamed = new Map<string, string>();
        this.columns.set((table.getAttribute('displayName') ?? table.getAttribute('name') ?? '').toLowerCase(), renamed);
        if (!corner || table.getAttribute('headerRowCount') === '0') continue;
        const taken = new Set<string>();
        columns.forEach((column, i) => {
          const cell = loaded.sheet!.cells.find((item) => item.row === Number(corner[2]) && item.column === columnNumber(corner[1]) + i) ?? null;
          const container = !cell ? null : cell.index !== null ? strings[cell.index] : inline.get(cell)?.node ?? null;
          const before: string = column.getAttribute('name') ?? '';
          let now = container ? plainText(container) : unheading(before);
          if (container && taken.has(now.toLowerCase())) {
            // Two headings must not be the same.
            let number = 2;
            while (taken.has(`${now} ${number}`.toLowerCase())) number++;
            const last = allByLocalName(container, 't').at(-1);
            last.textContent += ` ${number}`;
            now += ` ${number}`;
            if (cell!.index !== null) file.markChanged(stringsPart!); else inline.get(cell!)!.changed = true;
          }
          taken.add(now.toLowerCase());
          if (heading(now) === before) return;
          renamed.set(unheading(before).toLowerCase(), now);
          this.set(column, 'name', heading(now), part);
        });
      }
    }
  }

  private nameSheets(): void {
    const { file, sheets, sheetNames } = this.workbook;
    const taken = new Set(sheets.filter(({ name }) => !sheetNames.has(name)).map(({ name }) => name.toLowerCase()));
    for (const { name, element } of sheets) {
      const wanted = sheetNames.get(name);
      if (wanted === undefined) continue;
      const now = validSheetName(wanted, taken) || validSheetName(name, taken);
      taken.add(now.toLowerCase());
      if (now === name) continue;
      this.sheetNames.set(name.toLowerCase(), now);
      this.set(element, 'name', now, file.main);
    }
  }

  private adjustSheet(loaded: LoadedSheet): void {
    const sheet = loaded.sheet!;
    const followSpan = (span: { start: number; end: number; text: string }, now: string): void => { if (now !== span.text) sheet.replace(span, encode(now)); };
    for (const { formula, value, type } of sheet.cells) {
      if (!formula) continue;
      followSpan(formula, mapFormula(formula.text, this.names));
      // Until it is calculated again, a result is shown in the new words where they are known.
      if (value && type === 'str') followSpan(value, this.words.get(value.text) ?? value.text);
    }
    for (const span of sheet.formulas) followSpan(span, this.mapList(span.text) ?? mapFormula(span.text, this.names));
    for (const tag of [...sheet.tagsOf('filter'), ...sheet.tagsOf('customFilter')]) this.followTag(tag, 'val');
    for (const tag of sheet.tagsOf('cfRule')) this.followTag(tag, 'text');
    for (const tag of sheet.tagsOf('hyperlink')) {
      const location = tag.get('location');
      if (location) { const now = mapFormula(location, this.names); if (now !== location) tag.set('location', now); }
    }
    for (const { part, table } of this.tablesOf(loaded)) {
      for (const column of allByLocalName(table, 'tableColumn')) this.follow(column, 'totalsRowLabel', part);
      for (const name of ['calculatedColumnFormula', 'totalsRowFormula']) for (const node of allByLocalName(table, name)) this.followFormula(node, part);
      for (const name of ['filter', 'customFilter']) for (const node of allByLocalName(table, name)) this.follow(node, 'val', part);
    }
  }

  private followTag(tag: { get(name: string): string | null; set(name: string, value: string): void }, attribute: string): void {
    const now = this.words.get(tag.get(attribute) ?? '');
    if (now !== undefined) tag.set(attribute, now);
  }

  /** A list that is written out. Its items cannot hold a comma. */
  private mapList(formula: string): string | null {
    const items = listItems(formula);
    if (!items) return null;
    const mapped = items.map((item) => this.words.get(item) ?? this.words.get(item.trim()) ?? item);
    return mapped.some((item, i) => item !== items[i] && item.includes(',')) || mapped.join(',').length > 255 ? formula : `"${mapped.join(',').replace(/"/g, '""')}"`;
  }

  private adjustWorkbook(): void {
    const { file, sheets } = this.workbook;
    const root = file.dom(file.main).documentElement as any;
    for (const node of allByLocalName(root, 'definedName')) this.followFormula(node, file.main);
    if (!sheets.some(({ sheet }) => sheet?.cells.some(({ formula }) => formula))) return;
    // What formulas show is calculated anew when the workbook is opened.
    let calculation = childByLocalName(root, 'calcPr');
    if (!calculation) {
      calculation = root.ownerDocument.createElementNS(root.namespaceURI, root.prefix ? `${root.prefix}:calcPr` : 'calcPr');
      const before = ['definedNames', 'externalReferences', 'functionGroups', 'sheets'].map((name) => childByLocalName(root, name)).find(Boolean);
      root.insertBefore(calculation, before?.nextSibling ?? null);
    }
    this.set(calculation, 'fullCalcOnLoad', '1', file.main);
  }

  /** Parts that repeat names or texts: charts, shapes, pivot tables, slicers. */
  private adjustParts(): void {
    const { file } = this.workbook;
    for (const part of file.partNames()) {
      const isChart = /^xl\/charts\/chart/.test(part);
      const isDrawing = /^xl\/drawings\/drawing[^/]*\.xml$/.test(part);
      const isPivot = /^xl\/(?:pivotCache\/pivotCacheDefinition|pivotTables\/pivotTable|slicerCaches\/slicerCache|slicers\/slicer)[^/]*\.xml$/.test(part);
      if (!isChart && !isDrawing && !isPivot) continue;
      const dom = file.readOptional(part);
      if (!dom) continue;
      if (isChart) for (const node of allByLocalName(dom, 'f')) this.followFormula(node, part);
      if (isDrawing) {
        for (const node of allByLocalName(dom, 'sp')) {
          const link: string = node.getAttribute('textlink') ?? '';
          if (link) this.set(node, 'textlink', mapFormula(link, this.names), part);
        }
      }
      if (isPivot) this.adjustPivot(dom.documentElement, part);
    }
  }

  private adjustPivot(root: any, part: string): void {
    for (const source of allByLocalName(root, 'worksheetSource')) {
      const sheet: string = source.getAttribute('sheet') ?? '';
      if (sheet) this.set(source, 'sheet', this.names.sheet(sheet), part);
    }
    for (const [name, attribute] of [['cacheField', 'name'], ['s', 'v'], ['dataField', 'name'], ['pivotField', 'name'], ['slicer', 'caption'], ['slicerCacheDefinition', 'sourceName']]) {
      for (const node of [root, ...allByLocalName(root, name)]) if (node.localName === name) this.follow(node, attribute, part);
    }
    for (const attribute of ['rowHeaderCaption', 'colHeaderCaption', 'dataCaption', 'grandTotalCaption']) this.follow(root, attribute, part);
    if (root.localName === 'pivotCacheDefinition' && elements(root).some((item) => item.localName === 'cacheSource')) this.set(root, 'refreshOnLoad', '1', part);
  }
}
