/** Paragraphs of DrawingML (`a:p`: slides, text boxes, charts, SmartArt) as text with markers, and back. */
import { XMLSerializer } from '@xmldom/xmldom';
import { BREAKS_KEY, type CanonicalText } from '../../canonical.js';
import { LOOSE_MARKER } from '../../judge.js';
import type { Mark } from '../../types.js';
import { childByLocalName, elements } from '../xml.js';

export const A_NAMESPACE = 'http://schemas.openxmlformats.org/drawingml/2006/main';

const MARKER = /\[(f\d+)\]|\[\/(f\d+)\]|\[(o\d+)\/\]|\[br\/\]/g;
/** Things in an `a:rPr` that say nothing about how text looks. */
const NOT_LOOK = ['lang', 'altLang', 'dirty', 'err', 'noProof', 'smtClean', 'smtId', 'bmk'];
const serializer = new XMLSerializer();

const localName = (node: any): string => node.localName ?? node.nodeName.split(':').pop();
const runText = (node: any): string => elements(node).filter((item) => localName(item) === 't').map((item) => item.textContent ?? '').join('');

/** The look of a run as a string; runs with the same one share a marker. */
function lookOf(rPr: any | null): { key: string; node: any | null } {
  if (!rPr) return { key: '', node: null };
  const copy = rPr.cloneNode(true);
  for (const name of NOT_LOOK) copy.removeAttribute(name);
  return copy.attributes.length === 0 && elements(copy).length === 0 ? { key: '', node: null } : { key: serializer.serializeToString(copy), node: copy };
}

/** Whether a paragraph has text that could be translated. */
export const hasText = (paragraph: any): boolean => elements(paragraph).some((item) => ['r', 'fld'].includes(localName(item)) && runText(item).trim() !== '');

export function readParagraph(paragraph: any): CanonicalText {
  const styleMap = new Map<string, any>();
  const looks = new Map<string, string>();
  const breaks: any[] = [];
  let text = '';
  let open: string | null = null;
  let objects = 0;
  const close = (): void => { if (open) text += `[/${open}]`; open = null; };
  const object = (entry: any): void => { close(); const id = `o${++objects}`; styleMap.set(id, entry); text += `[${id}/]`; };

  for (const item of elements(paragraph)) {
    const name = localName(item);
    if (name === 'pPr' || name === 'endParaRPr') continue;
    if (name === 'br') {
      close();
      breaks.push({ originalNode: item });
      text += '[br/]';
    } else if (name === 'r') {
      const { key, node } = lookOf(childByLocalName(item, 'rPr'));
      // Text without a look of its own stands without markers; `[f0]` only exists in what is sent.
      let id: string | null = null;
      if (key) {
        id = looks.get(key) ?? null;
        if (!id) { id = `f${looks.size + 1}`; looks.set(key, id); styleMap.set(id, node); }
      }
      if (open !== id) { close(); if (id) { open = id; text += `[${id}]`; } }
      // Text that looks like a marker travels as an object.
      text += runText(item).replace(LOOSE_MARKER, (match) => { const literal = `o${++objects}`; styleMap.set(literal, { literal: match, kind: 'content' }); return `[${literal}/]`; });
    } else {
      object({ originalNodes: [item], kind: name === 'fld' ? 'field' : 'object' });
    }
  }
  close();
  if (breaks.length) styleMap.set(BREAKS_KEY, breaks);
  return { text, styleMap };
}

/** What a reader sees of an object. */
export const shownInParagraph = (entry: any): string => entry?.literal ?? (entry?.originalNodes ?? []).map((node: any) => runText(node)).join('');

const isOn = (value: string | null, off: string[] = ['0', 'false']): boolean => value !== null && !off.includes(value);

/** What a marker stands for. */
export function describeInParagraph(id: string, entry: any): Mark | null {
  if (id[0] === 'f') {
    if (!entry) return { kind: 'format' };
    const mark: Mark = { kind: 'format' };
    if (isOn(entry.getAttribute('b'))) mark.bold = true;
    if (isOn(entry.getAttribute('i'))) mark.italic = true;
    if (isOn(entry.getAttribute('u'), ['none'])) mark.underline = true;
    if (isOn(entry.getAttribute('strike'), ['noStrike'])) mark.strike = true;
    const shift = Number(entry.getAttribute('baseline') ?? 0);
    if (shift > 0) mark.raised = true;
    if (shift < 0) mark.lowered = true;
    if (childByLocalName(entry, 'highlight')) mark.marked = true;
    const color = childByLocalName(childByLocalName(entry, 'solidFill'), 'srgbClr')?.getAttribute('val') ?? '';
    if (/^[0-9a-f]{6}$/i.test(color)) mark.color = `#${color.toUpperCase()}`;
    return mark;
  }
  if (!entry) return null;
  return entry.literal ? { kind: 'text', text: entry.literal } : entry.kind === 'field' ? { kind: 'field', text: shownInParagraph(entry) } : { kind: 'object' };
}

/** Puts a canonical text into a paragraph, built from the same runs, breaks and objects that it was read from. */
export function writeParagraph(paragraph: any, canonical: string, styleMap: Map<string, any>): void {
  const document = paragraph.ownerDocument;
  const prefix = paragraph.prefix ? `${paragraph.prefix}:` : '';
  const create = (name: string): any => document.createElementNS(A_NAMESPACE, `${prefix}${name}`);
  const used = new Set<string>();
  const breaks: any[] = [...(styleMap.get(BREAKS_KEY) ?? [])];
  const keep = elements(paragraph).filter((item) => ['pPr', 'endParaRPr'].includes(localName(item)));
  for (const item of elements(paragraph)) if (!keep.includes(item)) paragraph.removeChild(item);
  const end = keep.find((item) => localName(item) === 'endParaRPr') ?? null;
  const add = (node: any): void => { paragraph.insertBefore(node, end); };

  let format: string | null = null;
  let index = 0;
  const text = (content: string): void => {
    if (!content) return;
    const run = create('r');
    const entry = format ? styleMap.get(format) : null;
    if (entry) run.appendChild(entry.cloneNode(true));
    const t = create('t');
    t.appendChild(document.createTextNode(content));
    run.appendChild(t);
    add(run);
  };

  for (const match of canonical.matchAll(MARKER)) {
    text(canonical.slice(index, match.index));
    index = match.index! + match[0].length;
    if (match[1]) format = match[1];
    else if (match[2]) format = null;
    else if (match[3]) {
      const entry = styleMap.get(match[3]);
      if (entry?.literal !== undefined) text(entry.literal);
      else for (const node of entry?.originalNodes ?? []) add(used.has(match[3]) ? node.cloneNode(true) : node);
      used.add(match[3]);
    } else {
      const original = breaks.shift()?.originalNode;
      add(original ? original.cloneNode(true) : create('br'));
    }
  }
  text(canonical.slice(index));
}

/** Marks runs with a language, so that PowerPoint and Excel check them with the right dictionary. */
export function setDrawingLanguage(paragraph: any, language: string): void {
  for (const run of elements(paragraph).filter((item) => ['r', 'fld'].includes(localName(item)))) {
    let rPr = childByLocalName(run, 'rPr');
    if (!rPr) {
      rPr = run.ownerDocument.createElementNS(A_NAMESPACE, `${run.prefix ? `${run.prefix}:` : ''}rPr`);
      run.insertBefore(rPr, run.firstChild);
    }
    rPr.setAttribute('lang', language);
  }
}
