/** Prepares a copy of a workbook for rendering: whole sheets, with the results formulas had and nothing that could be calculated. */
import { allByLocalName } from '../xml.js';
import { XlsxHandler } from './handler.js';
import { applyEdits, scan, type Edit } from './scan.js';
import { Sheet } from './sheet.js';
import { Layout } from './widths.js';

const ORDER = ['sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'sheetData', 'sheetCalcPr', 'sheetProtection', 'protectedRanges', 'scenarios', 'autoFilter', 'sortState', 'dataConsolidate', 'customSheetViews', 'mergeCells', 'phoneticPr',
  'conditionalFormatting', 'dataValidations', 'hyperlinks', 'printOptions', 'pageMargins', 'pageSetup'];
/** Of the author's page layout: where pages end is another matter for a preview. */
const LEFT_OUT = new Set(['rowBreaks', 'colBreaks', 'printOptions', 'pageMargins', 'pageSetup', 'customSheetViews']);

/** Printable widths in points, the smallest first: A4 upright, A4 lying, A3 lying. */
const PAPERS: Array<[width: number, setup: string]> = [[620, 'paperSize="9" fitToHeight="0"'], [950, 'paperSize="9" fitToHeight="0" orientation="landscape"'], [Infinity, 'paperSize="8" fitToHeight="0" orientation="landscape"']];

/** Width of all columns with any content, and of the row numbers. */
function usedWidth(sheet: Sheet): number {
  let last = 1;
  for (const columns of sheet.filled.values()) last = columns.reduce((most, column) => Math.max(most, column), last);
  return new Layout(sheet).points(1, Math.min(last, 500)) + 30;
}

function wholeSheet(xml: string): string {
  const edits: Edit[] = [];
  /** Children of the root. */
  const children: Array<{ name: string; start: number; end: number }> = [];
  let depth = 0;
  let formula = -1;
  let open: { name: string; start: number } | null = null;
  let prefix = '';
  scan(xml, (tag) => {
    if (tag.closing) depth--;
    if (depth === 0 && !tag.closing) prefix = tag.prefix;
    if (depth === 1) {
      if (tag.selfClosing) children.push({ name: tag.name, start: tag.start, end: tag.end });
      else if (!tag.closing) open = { name: tag.name, start: tag.start };
      else if (open) { children.push({ ...open, end: tag.end }); open = null; }
    }
    if (tag.name === 'f') {
      if (tag.selfClosing) edits.push({ start: tag.start, end: tag.end, text: '' });
      else if (!tag.closing) formula = tag.start;
      else if (formula >= 0) { edits.push({ start: formula, end: tag.end, text: '' }); formula = -1; }
    }
    if (!tag.closing && !tag.selfClosing) depth++;
  });
  const properties = children.find(({ name }) => name === 'sheetPr');
  const fit = `<${prefix}pageSetUpPr fitToPage="1"/>`;
  if (properties) {
    const before = xml.slice(properties.start, properties.end).replace(/<(?:[\w.-]+:)?pageSetUpPr[^>]*\/>/, '');
    const text = /\/>$/.test(before) && !before.includes('</') ? before.replace(/\/>$/, `>${fit}</${prefix}sheetPr>`) : before.replace(/(<\/(?:[\w.-]+:)?sheetPr>)$/, `${fit}$1`);
    edits.push({ start: properties.start, end: properties.end, text });
  }
  for (const { name, start, end } of children) if (LEFT_OUT.has(name)) edits.push({ start, end, text: '' });
  const rank = (name: string): number => { const at = ORDER.indexOf(name); return at < 0 ? ORDER.length : at; };
  const insert = (name: string, text: string): void => {
    const next = children.find((item) => rank(item.name) > rank(name));
    const at = next ? next.start : children.at(-1)?.end ?? -1;
    if (at >= 0) edits.push({ start: at, end: at, text });
  };
  if (!properties) insert('sheetPr', `<${prefix}sheetPr>${fit}</${prefix}sheetPr>`);
  insert('printOptions', `<${prefix}printOptions headings="1" gridLines="1"/>`);
  insert('pageMargins', `<${prefix}pageMargins left="0.3" right="0.3" top="0.6" bottom="0.5" header="0.3" footer="0.3"/>`);
  const width = usedWidth(new Sheet(xml));
  insert('pageSetup', `<${prefix}pageSetup ${PAPERS.find(([limit]) => width <= limit)![1]}/>`);
  return applyEdits(xml, edits);
}

export function prepareXlsx(buffer: Buffer): XlsxHandler {
  const file = new XlsxHandler(buffer);
  for (const { part, hasCells } of file.load()) {
    if (!hasCells) continue;
    try { file.setText(part, wholeSheet(file.text(part))); } catch { throw file.damaged(); }
  }
  for (const node of allByLocalName(file.dom(file.main), 'definedName')) {
    if (node.getAttribute('name') === '_xlnm.Print_Area') node.parentNode.removeChild(node);
  }
  const names = allByLocalName(file.dom(file.main), 'definedNames')[0];
  if (names && !names.childNodes.length) names.parentNode.removeChild(names);
  file.markChanged(file.main);
  return file;
}
