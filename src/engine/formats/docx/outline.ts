/** What a person following a translation sees of each paragraph: its kind and its readable text. */
import type { Mark, ParagraphKind } from '../../types.js';

const ancestor = (node: any, test: (item: any) => boolean): boolean => {
  for (let item = node?.parentNode; item; item = item.parentNode) if (item.nodeType === 1 && test(item)) return true;
  return false;
};
const elements = (node: any): any[] => (Array.from(node.childNodes) as any[]).filter((child) => child.nodeType === 1);
const child = (node: any, name: string): any => (node ? elements(node).find((item) => item.nodeName === name) ?? null : null);

/** Word stores text boxes a second time for old programs; that copy is not worth showing. */
export const isCopy = (paragraph: any): boolean => ancestor(paragraph, (item) => item.localName === 'Fallback');

export function paragraphKind(paragraph: any): ParagraphKind {
  const root = paragraph.ownerDocument.documentElement.localName as string;
  const byPart: Record<string, ParagraphKind> = { hdr: 'header', ftr: 'footer', footnotes: 'note', endnotes: 'note', comments: 'comment' };
  if (byPart[root]) return byPart[root];
  if (ancestor(paragraph, (item) => item.nodeName === 'w:txbxContent')) return 'box';
  if (ancestor(paragraph, (item) => item.nodeName === 'w:tc')) return 'table';
  const pPr = child(paragraph, 'w:pPr');
  if (/^(?:heading|title|subtitle)/i.test(child(pPr, 'w:pStyle')?.getAttribute('w:val') ?? '')) return 'heading';
  return child(pPr, 'w:numPr') ? 'list' : 'paragraph';
}

function shownText(nodes: any[]): string {
  return nodes.map((node) => (node.nodeName === 'w:t' ? node.textContent
    : node.nodeType === 1 && node.nodeName !== 'w:del' && node.nodeName !== 'w:moveFrom' ? shownText(elements(node)) : '')).join('');
}

/** What an object shows to a reader: the result of a field, or text that looks like a marker. */
export function shown(entry: any): string {
  if (!entry) return '';
  return entry.literal ?? (entry.kind === 'anchor' || !entry.originalNodes ? '' : shownText(entry.originalNodes));
}

const isOn = (node: any): boolean => node !== null && !/^(?:0|false|off|none)$/.test(node.getAttribute('w:val') ?? '');

function formatMark(rPr: any): Mark {
  const mark: Mark = { kind: 'format' };
  if (isOn(child(rPr, 'w:b'))) mark.bold = true;
  if (isOn(child(rPr, 'w:i'))) mark.italic = true;
  if (isOn(child(rPr, 'w:u'))) mark.underline = true;
  if (isOn(child(rPr, 'w:strike')) || isOn(child(rPr, 'w:dstrike'))) mark.strike = true;
  const place = child(rPr, 'w:vertAlign')?.getAttribute('w:val');
  if (place === 'superscript') mark.raised = true;
  if (place === 'subscript') mark.lowered = true;
  if (isOn(child(rPr, 'w:highlight'))) mark.marked = true;
  const color = child(rPr, 'w:color')?.getAttribute('w:val') ?? '';
  if (/^[0-9a-f]{6}$/i.test(color)) mark.color = `#${color.toUpperCase()}`;
  return mark;
}

const holds = (nodes: any[], names: string[]): boolean => nodes.some((node) => names.includes(node.localName) || holds(elements(node), names));

function objectMark(entry: any): Mark {
  if (entry.literal) return { kind: 'text', text: entry.literal };
  const nodes: any[] = entry.originalNodes ?? [entry.originalNode];
  if (nodes.length > 1 || nodes[0].nodeName === 'w:fldSimple') return { kind: 'field', text: shownText(nodes) };
  if (holds(nodes, ['footnoteReference', 'endnoteReference', 'commentReference'])) return { kind: 'note' };
  return { kind: holds(nodes, ['drawing', 'pict']) ? 'picture' : 'object' };
}

function containerMark(entry: any): Mark {
  if (entry.nodeName === 'w:ins' || entry.nodeName === 'w:moveTo') return { kind: 'inserted' };
  const code = (entry.before ?? []).map((node: any) => node.textContent).join('');
  return { kind: entry.nodeName === 'w:hyperlink' || /^\s*HYPERLINK\b/.test(code) ? 'link' : 'area' };
}

/** What a marker stands for. */
export const describe = (id: string, entry: any): Mark | null => (entry ? id[0] === 'f' ? formatMark(entry) : id[0] === 'h' ? containerMark(entry) : objectMark(entry) : null);
