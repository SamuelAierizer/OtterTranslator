/** Reads word lists from CSV/TSV text, TMX translation memories and Excel workbooks. */
import AdmZip from 'adm-zip';
import { DOMParser, type Element, type Node } from '@xmldom/xmldom';

export interface ImportedTerm { source: string; target: string; wrong: string[]; note: string }

/** A file that was read but cannot be used; the message can be shown as it is. */
export class WordTableError extends Error {}

/** Splits a line of a table that is separated by commas, semicolons or tabs, with quotes where a value has the separator. */
function splitLine(line: string, separator: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') { cell += '"'; i++; } else if (char === '"') quoted = false; else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === separator) { cells.push(cell); cell = ''; } else cell += char;
  }
  cells.push(cell);
  return cells.map((value) => value.trim());
}

/** Rows of cells: word, translation, and optionally wrong translations (separated by `|`) and a note, with an optional header. */
function termsOf(rows: string[][]): ImportedTerm[] {
  if (!rows.length) return [];
  const header = rows[0].map((cell) => cell.toLowerCase());
  const named = header.includes('source') && header.includes('target');
  const column = (name: string, fallback: number): number => (named ? header.indexOf(name) : fallback);
  const [source, target, wrong, note] = [column('source', 0), column('target', 1), column('wrong', 2), column('note', 3)];
  return rows.slice(named ? 1 : 0).flatMap((row) => (row[source] && row[target] ? [{
    source: row[source], target: row[target], wrong: wrong >= 0 && row[wrong] ? row[wrong].split('|').map((item) => item.trim()).filter(Boolean) : [], note: note >= 0 ? row[note] ?? '' : '',
  }] : []));
}

/** Reads a table separated by commas, semicolons or tabs. */
export function parseTable(text: string): ImportedTerm[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) return [];
  const separator = [',', ';', '\t'].map((candidate) => [candidate, lines[0].split(candidate).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  return termsOf(lines.map((line) => splitLine(line, separator)));
}

function parseXml(text: string): Element {
  // Entities are never needed in a word list and could be used to blow up memory.
  if (/<!ENTITY/i.test(text)) throw new WordTableError('This file declares XML entities, which are not accepted.');
  const document = new DOMParser({ onError: (level) => { if (level !== 'warning') throw new WordTableError('This file is damaged and cannot be read.'); } }).parseFromString(text, 'text/xml');
  if (!document.documentElement) throw new WordTableError('This file is damaged and cannot be read.');
  return document.documentElement;
}

const children = (parent: Element, name: string): Element[] =>
  Array.from(parent.childNodes).filter((node): node is Element => node.nodeType === 1 && ((node as Element).localName ?? (node as Element).nodeName) === name);
const descendants = (parent: Element, name: string): Element[] => Array.from(parent.getElementsByTagName(name)) as Element[];
const textOf = (element: Element | undefined): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** Native codes (`bpt`, `ept`, `ph`, `it`) hold the original file's markup, not words. */
const CODES = new Set(['bpt', 'ept', 'ph', 'it', 'ut']);
function segmentText(segment: Element | undefined): string {
  const collect = (node: Node): string => (node.nodeType === 3 || node.nodeType === 4 ? node.nodeValue ?? ''
    : node.nodeType === 1 && !CODES.has((node as Element).localName ?? '') ? Array.from(node.childNodes).map(collect).join('') : '');
  return segment ? collect(segment).replace(/\s+/g, ' ').trim() : '';
}

export const isTmx = (text: string): boolean => /^\s*(?:\uFEFF)?(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<tmx[\s>]/i.test(text);

/** Translation units of a TMX file, in the languages of the list. Inline codes are dropped; their text stays. */
export function parseTmx(text: string, from: string, to: string): ImportedTerm[] {
  const root = parseXml(text.replace(/^\uFEFF/, ''));
  if (root.localName !== 'tmx') throw new WordTableError('This is not a TMX file.');
  const fits = (lang: string | null, wanted: string): boolean => {
    const have = (lang ?? '').toLowerCase().replace('_', '-');
    const want = wanted.toLowerCase();
    return have === want || have.split('-')[0] === want.split('-')[0];
  };
  const language = (variant: Element): string | null => variant.getAttribute('xml:lang') ?? variant.getAttribute('lang');
  const terms = descendants(root, 'tu').flatMap((unit) => {
    const variants = children(unit, 'tuv');
    const pick = (lang: string): string => {
      const variant = variants.find((candidate) => fits(language(candidate), lang));
      return variant ? segmentText(children(variant, 'seg')[0]) : '';
    };
    const note = textOf(children(unit, 'note')[0]);
    const source = pick(from);
    const target = pick(to);
    return source && target ? [{ source, target, wrong: [], note }] : [];
  });
  if (!terms.length && descendants(root, 'tu').length) throw new WordTableError(`This TMX file has no entries in both ${from} and ${to}.`);
  return terms;
}

const MAX_ENTRIES = 500;
const MAX_UNPACKED = 40 * 1024 * 1024;

/** The first sheet of an Excel workbook, read as a table. */
export function parseWorkbook(buffer: Buffer): ImportedTerm[] {
  let zip: AdmZip;
  try { zip = new AdmZip(buffer); } catch { throw new WordTableError('This file cannot be read as an Excel workbook.'); }
  const entries = zip.getEntries();
  if (entries.length > MAX_ENTRIES || entries.reduce((sum, entry) => sum + entry.header.size, 0) > MAX_UNPACKED) throw new WordTableError('This workbook is too large to import.');
  const read = (name: string): string | null => entries.find((entry) => entry.entryName === name)?.getData().toString('utf8') ?? null;
  const workbook = read('xl/workbook.xml');
  if (!workbook) throw new WordTableError('This file cannot be read as an Excel workbook.');

  const firstSheet = descendants(parseXml(workbook), 'sheet')[0];
  const relationId = firstSheet?.getAttribute('r:id');
  const relations = read('xl/_rels/workbook.xml.rels');
  const target = relationId && relations ? descendants(parseXml(relations), 'Relationship').find((relation) => relation.getAttribute('Id') === relationId)?.getAttribute('Target') : null;
  const sheetPath = target ? (target.startsWith('/') ? target.slice(1) : `xl/${target}`) : 'xl/worksheets/sheet1.xml';
  const sheet = read(sheetPath);
  if (!sheet) throw new WordTableError('The first sheet of this workbook is missing.');

  const sharedXml = read('xl/sharedStrings.xml');
  const shared = sharedXml ? children(parseXml(sharedXml), 'si').map((item) => descendants(item, 't').filter((t) => (t.parentNode as Element | null)?.localName !== 'rPh').map((t) => t.textContent ?? '').join('')) : [];
  const columnOf = (reference: string | null, fallback: number): number => {
    const letters = /^([A-Z]+)/i.exec(reference ?? '')?.[1];
    return letters ? [...letters.toUpperCase()].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1 : fallback;
  };
  const rows = descendants(parseXml(sheet), 'row').map((row) => {
    const cells: string[] = [];
    children(row, 'c').forEach((cell, index) => {
      const type = cell.getAttribute('t');
      const value = type === 's' ? shared[Number(textOf(children(cell, 'v')[0]))] ?? ''
        : type === 'inlineStr' ? descendants(cell, 't').map((t) => t.textContent ?? '').join('')
        : textOf(children(cell, 'v')[0]);
      cells[columnOf(cell.getAttribute('r'), index)] = value.trim();
    });
    return Array.from(cells, (cell) => cell ?? '');
  });
  return termsOf(rows);
}
