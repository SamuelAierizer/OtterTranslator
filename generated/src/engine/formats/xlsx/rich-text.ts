/** Text of a cell or comment: plain, or runs with a look each. Read into canonical text and written back. */
import type { Document } from '@xmldom/xmldom';
import { BREAKS_KEY, type CanonicalText } from '../../canonical.js';
import { LOOSE_MARKER } from '../../judge.js';
import type { Mark } from '../../types.js';
import { childByLocalName, elements } from '../xml.js';

export const S_NAMESPACE = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const BASE_KEY = '__base';
/** `_x000D_` and the like stand for characters XML cannot hold. */
const LITERAL = new RegExp(`${LOOSE_MARKER.source}|_x[0-9a-f]{4}_`, 'gi');
/** Says which character set a font file has; nothing a reader sees. */
const INVISIBLE = new Set(['family', 'charset', 'scheme', 'condense', 'extend']);

const textOf = (node: any): string => childByLocalName(node, 't')?.textContent ?? '';
const look = (rPr: any): string => elements(rPr).filter((item) => !INVISIBLE.has(item.localName)).map((item) => item.toString()).sort().join('');

/** What the text shows. */
export const plainText = (container: any): string => elements(container).map((item) => (item.localName === 't' ? item.textContent : item.localName === 'r' ? textOf(item) : '')).join('');

export function readRichText(container: any): CanonicalText {
  const runs = elements(container).flatMap((item) => (item.localName === 't' ? [{ text: item.textContent as string, rPr: null }]
    : item.localName === 'r' ? [{ text: textOf(item), rPr: childByLocalName(item, 'rPr') }] : []));
  const lengths = new Map<string, number>();
  for (const { text, rPr } of runs) lengths.set(look(rPr), (lengths.get(look(rPr)) ?? 0) + text.length);
  const plain = [...lengths].reduce<[string, number] | null>((best, entry) => (!best || entry[1] > best[1] ? entry : best), null)?.[0] ?? '';

  const styleMap = new Map<string, any>();
  const breaks: Array<{ boundary: boolean }> = [];
  /** Ids by look. */
  const formats = new Map<string, string>();
  styleMap.set(BASE_KEY, runs.find(({ rPr }) => rPr && look(rPr) === plain)?.rPr.cloneNode(true) ?? null);
  let objects = 0;
  let text = '';
  let format: { id: string; look: string } | null = null;
  for (const run of runs) {
    if (!run.text) continue;
    const wanted = look(run.rPr) === plain ? null : look(run.rPr);
    if (format && format.look !== wanted) { text += `[/${format.id}]`; format = null; }
    if (wanted !== null && !format) {
      format = { id: formats.get(wanted) ?? `f${formats.size + 1}`, look: wanted };
      if (!formats.has(wanted)) styleMap.set(format.id, run.rPr?.cloneNode(true) ?? container.ownerDocument.createElementNS(S_NAMESPACE, 'rPr'));
      formats.set(wanted, format.id);
      text += `[${format.id}]`;
    }
    text += run.text.replace(LITERAL, (literal) => {
      const id = `o${++objects}`;
      styleMap.set(id, { literal, kind: 'content' });
      return `[${id}/]`;
    }).replace(/\r\n?|\n/g, () => { breaks.push({ boundary: false }); return '[br/]'; });
  }
  if (format) text += `[/${format.id}]`;
  if (breaks.length) styleMap.set(BREAKS_KEY, breaks);
  return { text, styleMap };
}

export const shownInRichText = (entry: any): string => entry?.literal ?? '';

export function describeRichText(id: string, entry: any): Mark | null {
  if (!entry) return null;
  if (entry.literal) return { kind: 'text', text: entry.literal };
  const has = (name: string): boolean => { const item = childByLocalName(entry, name); return Boolean(item) && !/^(?:0|false|none)$/.test(item.getAttribute('val') ?? ''); };
  const mark: Mark = { kind: 'format' };
  if (has('b')) mark.bold = true;
  if (has('i')) mark.italic = true;
  if (has('u')) mark.underline = true;
  if (has('strike')) mark.strike = true;
  const place = childByLocalName(entry, 'vertAlign')?.getAttribute('val');
  if (place === 'superscript') mark.raised = true;
  if (place === 'subscript') mark.lowered = true;
  const color = childByLocalName(entry, 'color')?.getAttribute('rgb') ?? '';
  if (/^[0-9a-f]{8}$/i.test(color)) mark.color = `#${color.slice(2).toUpperCase()}`;
  return mark;
}

const TOKEN = /(\[(?:\/?[fh]\d+|o\d+\/|br\/)\])/;

export function writeRichText(container: any, text: string, styleMap: Map<string, any>): void {
  const dom = container.ownerDocument as Document;
  const prefix = container.prefix ? `${container.prefix}:` : '';
  const create = (name: string): any => dom.createElementNS(S_NAMESPACE, prefix + name);
  const base = styleMap.get(BASE_KEY);
  const runs: Array<{ text: string; rPr: any }> = [];
  let format: string | null = null;
  for (const token of text.split(TOKEN).filter(Boolean)) {
    const tag = token.match(/^\[(\/?)([fo])(\d+)(\/?)\]$/);
    if (tag?.[2] === 'f') { format = tag[1] ? null : `f${tag[3]}`; continue; }
    const value = token === '[br/]' ? '\n' : tag ? styleMap.get(`o${tag[3]}`)?.literal ?? '' : token;
    const rPr = format ? styleMap.get(format) : base;
    if (runs.at(-1)?.rPr === rPr) runs.at(-1)!.text += value; else runs.push({ text: value, rPr });
  }
  // Readings of the old words (rPh) go, too: they would not fit the new ones.
  for (const item of elements(container)) container.removeChild(item);
  const addText = (parent: any, value: string): void => {
    const node = create('t');
    if (/^\s|\s$|\n/.test(value)) node.setAttribute('xml:space', 'preserve');
    node.textContent = value;
    parent.appendChild(node);
  };
  if (runs.every(({ rPr }) => !rPr)) { addText(container, runs.map((run) => run.text).join('')); return; }
  for (const run of runs) {
    const node = create('r');
    if (run.rPr && elements(run.rPr).length) node.appendChild(run.rPr.cloneNode(true));
    addText(node, run.text);
    container.appendChild(node);
  }
}
