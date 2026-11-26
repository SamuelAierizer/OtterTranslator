/**
 * Makes room for longer text. Table rows, text boxes and frames may have a fixed height; text that
 * no longer fits would be cut off. Their height is estimated before and after translation, and
 * those that became too small are enlarged. Nothing else about the layout changes.
 */
import type { Document } from '@xmldom/xmldom';
import { LineCounter } from '../text-metrics.js';
import type { Issue } from '../../types.js';

const W_NAMESPACE = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const A_NAMESPACE = 'http://schemas.openxmlformats.org/drawingml/2006/main';
/** Marks an area while its paragraphs are rebuilt: drawings are copied, attributes travel along. */
const MARK = 'otter-area';

const TWIP = 1 / 20;
const EMU = 1 / 12_700;
/** Estimates differ from Word's layout; a little spare room is better than a cut-off line. */
const MARGIN = 1.08;

const elements = (node: any): any[] => (Array.from(node.childNodes) as any[]).filter((child) => child.nodeType === 1);
const child = (node: any, name: string): any => (node ? elements(node).find((item) => item.nodeName === name) ?? null : null);
const local = (node: any, name: string): any => (node ? elements(node).find((item) => item.localName === name) ?? null : null);
const number = (node: any, name: string): number | null => {
  const value = node?.getAttribute?.(name);
  return value && Number.isFinite(Number(value)) ? Number(value) : null;
};
const ancestor = (node: any, test: (item: any) => boolean): any => {
  for (let item = node.parentNode; item; item = item.parentNode) if (item.nodeType === 1 && test(item)) return item;
  return null;
};

// --- how tall text is -----------------------------------------------------------------------------

interface Look { size: number; line: number; rule: string; before: number; after: number }

/** Resolves font size and spacing of a paragraph: document defaults, style with its bases, own. */
class Styles {
  private styles = new Map<string, any>();
  private cache = new Map<string, Look>();
  private base: Look = { size: 10, line: 240, rule: 'auto', before: 0, after: 0 };
  private normal = '';

  constructor(dom: Document | null) {
    if (!dom) return;
    this.base = apply(this.base, child(dom.getElementsByTagName('w:pPrDefault')[0], 'w:pPr'), child(dom.getElementsByTagName('w:rPrDefault')[0], 'w:rPr'));
    for (const style of Array.from(dom.getElementsByTagName('w:style')) as any[]) {
      if (style.getAttribute('w:type') !== 'paragraph') continue;
      this.styles.set(style.getAttribute('w:styleId'), style);
      if (style.getAttribute('w:default') === '1') this.normal = style.getAttribute('w:styleId');
    }
  }

  private style(id: string, depth = 0): Look {
    const known = this.cache.get(id);
    if (known) return known;
    const style = this.styles.get(id);
    if (!style || depth > 20) return this.base;
    const parent = child(style, 'w:basedOn')?.getAttribute('w:val');
    const look = apply(parent ? this.style(parent, depth + 1) : this.base, child(style, 'w:pPr'), child(style, 'w:rPr'));
    this.cache.set(id, look);
    return look;
  }

  of(paragraph: any): Look {
    const pPr = child(paragraph, 'w:pPr');
    return apply(this.style(child(pPr, 'w:pStyle')?.getAttribute('w:val') ?? this.normal), pPr, child(pPr, 'w:rPr'));
  }
}

function apply(look: Look, pPr: any, rPr: any): Look {
  const spacing = child(pPr, 'w:spacing');
  const size = number(child(rPr, 'w:sz'), 'w:val');
  return {
    size: size === null ? look.size : size / 2,
    line: number(spacing, 'w:line') ?? look.line,
    rule: spacing?.getAttribute('w:lineRule') || (number(spacing, 'w:line') === null ? look.rule : 'auto'),
    before: (number(spacing, 'w:before') ?? look.before / TWIP) * TWIP,
    after: (number(spacing, 'w:after') ?? look.after / TWIP) * TWIP,
  };
}

function paragraphHeight(paragraph: any, width: number, styles: Styles): number {
  const look = styles.of(paragraph);
  const pPr = child(paragraph, 'w:pPr');
  const indent = child(pPr, 'w:ind');
  const inset = ['w:left', 'w:start', 'w:right', 'w:end'].reduce((sum, name) => sum + Math.max(0, number(indent, name) ?? 0) * TWIP, 0);
  const available = Math.max(20, width - inset - (child(pPr, 'w:numPr') && !inset ? 18 : 0));

  let largest = 0;
  let picture = 0;
  const counter = new LineCounter(available);
  const walk = (node: any, size: number, bold: boolean): void => {
    for (const item of elements(node)) {
      if (item.nodeName === 'w:p' || item.nodeName === 'w:pPr' || item.nodeName === 'w:del' || item.nodeName === 'w:moveFrom') continue;
      if (item.nodeName === 'w:r') {
        const own = number(child(child(item, 'w:rPr'), 'w:sz'), 'w:val');
        walk(item, own === null ? look.size : own / 2, Boolean(child(child(item, 'w:rPr'), 'w:b')));
      } else if (item.nodeName === 'w:t') {
        if (item.textContent) largest = Math.max(largest, size);
        counter.add(item.textContent, size * (bold ? 1.06 : 1));
      } else if (item.nodeName === 'w:tab') {
        if (node.nodeName === 'w:r') counter.advance(36);
      } else if (item.nodeName === 'w:br' || item.nodeName === 'w:cr') counter.newLine();
      else if (item.localName === 'inline') picture += (number(local(item, 'extent'), 'cy') ?? 0) * EMU;
      else if (item.localName !== 'anchor' && item.localName !== 'Fallback') walk(item, size, bold);
    }
  };
  walk(paragraph, look.size, false);
  const natural = (largest || look.size) * 1.17;
  const lineHeight = look.rule === 'exact' ? look.line * TWIP : look.rule === 'atLeast' ? Math.max(natural, look.line * TWIP) : natural * look.line / 240;
  return counter.lines * lineHeight + picture + look.before + look.after;
}

/** Height of a cell's or box's content. Space after its last paragraph is not visible text. */
function contentHeight(container: any, width: number, styles: Styles): number {
  const last = elements(container).at(-1);
  const trailing = last?.nodeName === 'w:p' ? styles.of(last).after : 0;
  return blocksHeight(container, width, styles) - trailing;
}

function blocksHeight(container: any, width: number, styles: Styles): number {
  return elements(container).reduce((sum, item) => {
    if (item.nodeName === 'w:p') return sum + paragraphHeight(item, width, styles);
    if (item.nodeName === 'w:tbl') return sum + elements(item).filter((row) => row.nodeName === 'w:tr').reduce((rows, row) => rows + rowHeight(row, styles), 0);
    if (item.nodeName === 'w:sdt') return sum + blocksHeight(child(item, 'w:sdtContent') ?? item, width, styles);
    return sum;
  }, 0);
}

/** A column without any stated width is taken to be narrow. */
const UNKNOWN_WIDTH = 2000;

function rowHeight(row: any, styles: Styles): number {
  const table = row.parentNode;
  const grid = elements(child(table, 'w:tblGrid') ?? { childNodes: [] }).map((column) => number(column, 'w:w') ?? 0);
  let column = 0;
  return elements(row).filter((cell) => cell.nodeName === 'w:tc').reduce((height, cell) => {
    const tcPr = child(cell, 'w:tcPr');
    const span = number(child(tcPr, 'w:gridSpan'), 'w:val') ?? 1;
    const fromGrid = grid.slice(column, column + span).reduce((sum, value) => sum + value, 0);
    column += span;
    // Vertical text and cells merged over several rows do not decide this row's height.
    if (/^(?:bt|tb)/.test(child(tcPr, 'w:textDirection')?.getAttribute('w:val') ?? '') || child(tcPr, 'w:vMerge')) return height;
    const tcW = child(tcPr, 'w:tcW');
    const own = tcW?.getAttribute('w:type') === 'dxa' ? number(tcW, 'w:w') : null;
    // Programs disagree on which counts when they differ; the narrower one is the safe assumption.
    const width = (own && fromGrid ? Math.min(own, fromGrid) : own || fromGrid) || UNKNOWN_WIDTH;
    return Math.max(height, contentHeight(cell, width * TWIP - 10.8, styles));
  }, 0);
}

// --- what has a fixed height ------------------------------------------------------------------------

interface Area {
  /** Current height in points. */
  available: number;
  /** Estimated height of the text, in points. */
  need: number;
  /** Grows by itself, so that it may be opened whenever its text got longer. */
  flexible: boolean;
  /** Adds points, or lets the area grow by itself; false when that cannot be done safely. */
  grow(points: number): boolean;
}

function rowArea(row: any, styles: Styles): Area | null {
  const height = child(child(row, 'w:trPr'), 'w:trHeight');
  if (height?.getAttribute('w:hRule') !== 'exact') return null;
  const value = number(height, 'w:val') ?? 0;
  return { available: value * TWIP, need: rowHeight(row, styles), flexible: true, grow: letGrow(height) };
}

/** The height becomes a minimum: nothing changes where the text fits after all. */
const letGrow = (node: any): Area['grow'] => () => {
  node.setAttributeNS(W_NAMESPACE, 'w:hRule', 'atLeast');
  return true;
};

function frameArea(paragraph: any, styles: Styles): Area | null {
  const frame = child(child(paragraph, 'w:pPr'), 'w:framePr');
  const value = number(frame, 'w:h');
  const width = number(frame, 'w:w');
  if (frame?.getAttribute('w:hRule') !== 'exact' || value === null || width === null) return null;
  return { available: value * TWIP, need: paragraphHeight(paragraph, width * TWIP, styles), flexible: true, grow: letGrow(frame) };
}

function boxArea(content: any, styles: Styles): Area | null {
  const shape = ancestor(content, (item) => item.localName === 'wsp');
  return shape ? drawingArea(content, shape, styles) : vmlArea(content, styles);
}

function drawingArea(content: any, shape: any, styles: Styles): Area | null {
  const body = local(shape, 'bodyPr');
  const size = local(local(local(shape, 'spPr'), 'xfrm'), 'ext');
  const holder = ancestor(shape, (item) => item.localName === 'anchor' || item.localName === 'inline');
  const extent = local(holder, 'extent');
  const width = number(size, 'cx') ?? number(extent, 'cx');
  const height = number(size, 'cy') ?? number(extent, 'cy');
  if (width === null || height === null) return null;
  const inset = (name: string, standard: number): number => (number(body, name) ?? standard) * EMU;
  return {
    available: height * EMU - inset('tIns', 45_720) - inset('bIns', 45_720),
    need: contentHeight(content, width * EMU - inset('lIns', 91_440) - inset('rIns', 91_440), styles),
    flexible: false,
    grow(points) {
      const grouped = ancestor(shape, (item) => item.localName === 'wgp' || item.localName === 'grpSp');
      const vertical = (body?.getAttribute('vert') || 'horz') !== 'horz';
      const relative = holder && elements(holder).some((item) => item.localName === 'sizeRelV');
      if (grouped || vertical || relative) return false;
      for (const node of [size, extent]) if (number(node, 'cy') !== null) node.setAttribute('cy', String(Math.round(number(node, 'cy')! + points / EMU)));
      if (body) {
        for (const item of elements(body)) if (/^(?:noAutofit|normAutofit)$/.test(item.localName)) body.removeChild(item);
        if (!local(body, 'spAutoFit')) {
          const warp = local(body, 'prstTxWarp');
          body.insertBefore(body.ownerDocument.createElementNS(A_NAMESPACE, 'a:spAutoFit'), warp ? warp.nextSibling : body.firstChild);
        }
      }
      return true;
    },
  };
}

const POINTS: Record<string, number> = { pt: 1, in: 72, cm: 72 / 2.54, mm: 72 / 25.4, px: 0.75 };

function vmlArea(content: any, styles: Styles): Area | null {
  const shape = ancestor(content, (item) => item.localName !== 'textbox');
  const style: string = shape?.getAttribute('style') ?? '';
  const read = (name: string): { value: number; unit: string } | null => {
    const match = style.match(new RegExp(`(?:^|;)\\s*${name}:\\s*([\\d.]+)(pt|in|cm|mm|px)`));
    return match ? { value: Number(match[1]), unit: match[2] } : null;
  };
  const width = read('width');
  const height = read('height');
  if (!width || !height) return null;
  return {
    available: height.value * POINTS[height.unit] - 7.2,
    need: contentHeight(content, width.value * POINTS[width.unit] - 14.4, styles),
    flexible: false,
    grow(points) {
      if (ancestor(shape, (item) => item.localName === 'group') || /layout-flow:\s*vertical/.test(style)) return false;
      const grown = Math.round((height.value + points / POINTS[height.unit]) * 100) / 100;
      shape.setAttribute('style', style.replace(/((?:^|;)\s*height:\s*)[\d.]+/, `$1${grown}`));
      return true;
    },
  };
}

// --- before and after -------------------------------------------------------------------------------

export interface Room {
  /** Enlarges what became too small, and says what was or could not be enlarged. */
  adjust(): Issue[];
}

const areaOf = (node: any, styles: Styles): Area | null => (node.nodeName === 'w:tr' ? rowArea(node, styles)
  : node.nodeName === 'w:p' ? frameArea(node, styles) : boxArea(node, styles));

/** Call before translations are put in place; `blockIds` maps paragraphs to their block ids. */
export function measureRoom(dom: Document, partName: string, stylesDom: Document | null, blockIds: Map<any, string>): Room {
  const styles = new Styles(stylesDom);
  const before = new Map<string, { need: number; length: number; blockId: string; source: string; copy: boolean }>();
  const candidates = ['w:tr', 'w:txbxContent', 'w:p'].flatMap((name) => Array.from(dom.getElementsByTagName(name)) as any[]);
  for (const node of candidates) {
    const area = areaOf(node, styles);
    if (!area) continue;
    const paragraphs = node.nodeName === 'w:p' ? [node] : Array.from(node.getElementsByTagName('w:p')) as any[];
    const first = paragraphs.find((paragraph) => blockIds.has(paragraph));
    if (!first) continue;
    const id = String(before.size + 1);
    node.setAttribute(MARK, id);
    before.set(id, {
      need: area.need,
      length: node.textContent.length,
      blockId: blockIds.get(first)!,
      source: (Array.from(first.getElementsByTagName('w:t')) as any[]).map((text) => text.textContent).join('').trim().slice(0, 200),
      // Word writes a text box a second time for old programs; one notice is enough.
      copy: Boolean(ancestor(node, (item) => item.localName === 'Fallback')),
    });
  }

  return {
    adjust(): Issue[] {
      const issues: Array<Issue & { order: number }> = [];
      if (!before.size) return [];
      for (const node of ['w:tr', 'w:txbxContent', 'w:p'].flatMap((name) => Array.from(dom.getElementsByTagName(name)) as any[])) {
        const id = node.getAttribute(MARK);
        if (!id) continue;
        node.removeAttribute(MARK);
        const old = before.get(id)!;
        const area = areaOf(node, styles);
        const wanted = area ? area.need * MARGIN : 0;
        if (!area || wanted <= area.available) continue;
        if (area.need <= old.need && !(area.flexible && node.textContent.length > old.length)) continue;
        const grown = area.grow(wanted - Math.max(area.available, old.need));
        if (old.copy) continue;
        issues.push({
          code: grown ? 'box-grown' : 'may-overflow', blockId: old.blockId, partName, source: old.source, order: Number(id),
          detail: grown ? 'A box or row of fixed height was made taller so that the longer text fits.' : 'The longer text may not fit in its box, which could not be enlarged automatically.',
        });
      }
      return issues.map(({ order: _order, ...issue }) => issue);
    },
  };
}
