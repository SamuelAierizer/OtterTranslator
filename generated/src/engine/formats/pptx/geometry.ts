/** Where shapes are on a slide, and which shapes of its layout and master they take their properties from. */
import type { Document } from '@xmldom/xmldom';
import type { Place } from '../../types.js';
import { all, ancestor, child, elements, number } from '../xml.js';

export const EMU = 1 / 12_700;

/** In points. */
export interface Rect { x: number; y: number; width: number; height: number }
export interface Frame extends Rect {
  /** Degrees, 0 to 360. */
  rotation: number;
  /** The element that says so, if the shape itself does. */
  own: any;
  grouped: boolean;
}

const SHAPES = new Set(['p:sp', 'p:pic', 'p:graphicFrame', 'p:cxnSp', 'dsp:sp']);

/** The shape a node belongs to. */
export const shapeOf = (node: any): any => (SHAPES.has(node?.nodeName) ? node : ancestor(node, (item) => SHAPES.has(item.nodeName)));

export interface Placeholder { type: string; idx: string }

export function placeholderOf(shape: any): Placeholder | null {
  const ph = elements(shape).flatMap((item) => (/^p:nv\w+Pr$/.test(item.nodeName) ? [child(child(item, 'p:nvPr'), 'p:ph')] : [])).find(Boolean);
  return ph ? { type: ph.getAttribute('type') || 'obj', idx: ph.getAttribute('idx') || '0' } : null;
}

/** What kind of text a placeholder holds. */
export const isTitle = (type: string): boolean => type === 'title' || type === 'ctrTitle';
export const isMeta = (type: string): boolean => /^(?:ftr|hdr|dt|sldNum)$/.test(type);

function matching(dom: Document, wanted: Placeholder, byIndex: boolean): any {
  const candidates = all(dom, 'p:sp').concat(all(dom, 'p:pic'), all(dom, 'p:graphicFrame')).flatMap((shape) => {
    const ph = placeholderOf(shape);
    return ph ? [{ shape, ph }] : [];
  });
  const group = ({ type }: Placeholder): string => (isTitle(type) ? 'title' : isMeta(type) ? type : 'body');
  // Titles and footers are found by what they are; the rest by number, which the master does not know.
  return (byIndex && !isTitle(wanted.type) ? candidates.find(({ ph }) => ph.idx === wanted.idx && !isTitle(ph.type))?.shape : null)
    ?? candidates.find(({ ph }) => ph.type === wanted.type)?.shape
    ?? candidates.find(({ ph }) => group(ph) === group(wanted))?.shape ?? null;
}

export class Geometry {
  private inherited = new Map<any, any[]>();

  /** `layout` and `master` of the slide; a layout has only a master, a master neither. */
  constructor(private layout: Document | null, readonly master: Document | null) {}

  /** The shape, and the placeholders it takes what it does not say from: the nearest first. */
  chain(shape: any): any[] {
    const known = this.inherited.get(shape);
    if (known) return known;
    const ph = placeholderOf(shape);
    const fromLayout = ph && this.layout ? matching(this.layout, ph, true) : null;
    // The layout may name the kind more precisely than the slide.
    const fromMaster = ph && this.master ? matching(this.master, (fromLayout && placeholderOf(fromLayout)) ?? ph, false) : null;
    const chain = [shape, fromLayout, fromMaster].filter(Boolean);
    this.inherited.set(shape, chain);
    return chain;
  }

  frame(shape: any): Frame | null {
    for (const [index, item] of this.chain(shape).entries()) {
      const xfrm = child(item, 'p:xfrm') ?? child(child(item, 'p:spPr'), 'a:xfrm') ?? child(child(item, 'dsp:spPr'), 'a:xfrm');
      const off = child(xfrm, 'a:off');
      const ext = child(xfrm, 'a:ext');
      if (!off || !ext) continue;
      const rect = { x: number(off, 'x') ?? 0, y: number(off, 'y') ?? 0, width: number(ext, 'cx') ?? 0, height: number(ext, 'cy') ?? 0 };
      let grouped = false;
      for (let group = ancestor(item, (node) => node.nodeName === 'p:grpSp'); group; group = ancestor(group, (node) => node.nodeName === 'p:grpSp')) {
        grouped = true;
        const outer = child(child(group, 'p:grpSpPr'), 'a:xfrm');
        const [to, size, from, inner] = ['a:off', 'a:ext', 'a:chOff', 'a:chExt'].map((name) => child(outer, name));
        const [scaleX, scaleY] = [['cx', 'cx'], ['cy', 'cy']].map(([a, b]) => (number(size, a) ?? 0) / (number(inner, b) || NaN));
        if (!to || !from || !Number.isFinite(scaleX) || !Number.isFinite(scaleY)) continue;
        rect.x = (number(to, 'x') ?? 0) + (rect.x - (number(from, 'x') ?? 0)) * scaleX;
        rect.y = (number(to, 'y') ?? 0) + (rect.y - (number(from, 'y') ?? 0)) * scaleY;
        rect.width *= scaleX;
        rect.height *= scaleY;
      }
      const rotation = (((number(xfrm, 'rot') ?? 0) / 60_000) % 360 + 360) % 360;
      return { x: rect.x * EMU, y: rect.y * EMU, width: rect.width * EMU, height: rect.height * EMU, rotation, own: index === 0 ? xfrm : null, grouped };
    }
    return null;
  }

  /** Where a paragraph or shape is seen. */
  place(node: any, page: number): Place {
    const shape = shapeOf(node);
    const frame = shape && this.frame(shape);
    if (!frame) return { page };
    const cell = ancestor(node, (item) => item.nodeName === 'a:tc');
    return { page, box: rounded(cell ? cellRect(cell, frame) : turned(frame)) };
  }
}

const round = (value: number): number => Math.round(value * 10) / 10;
const rounded = ({ x, y, width, height }: Rect): Rect => ({ x: round(x), y: round(y), width: round(width), height: round(height) });

/** The room a turned shape takes up. */
function turned(frame: Frame): Rect {
  if (frame.rotation % 180 < 45 || frame.rotation % 180 > 135) return frame;
  return { x: frame.x + (frame.width - frame.height) / 2, y: frame.y + (frame.height - frame.width) / 2, width: frame.height, height: frame.width };
}

function cellRect(cell: any, frame: Rect): Rect {
  const row = cell.parentNode;
  const table = row.parentNode;
  const widths = elements(child(table, 'a:tblGrid')).map((column) => (number(column, 'w') ?? 0) * EMU);
  const rows = elements(table).filter((item) => item.nodeName === 'a:tr');
  const heights = rows.map((item) => (number(item, 'h') ?? 0) * EMU);
  const sum = (list: number[]): number => list.reduce((total, value) => total + value, 0);
  const column = elements(row).filter((item) => item.nodeName === 'a:tc').indexOf(cell);
  const index = rows.indexOf(row);
  return {
    x: frame.x + sum(widths.slice(0, column)), y: frame.y + sum(heights.slice(0, index)),
    width: sum(widths.slice(column, column + (number(cell, 'gridSpan') ?? 1))), height: sum(heights.slice(index, index + (number(cell, 'rowSpan') ?? 1))),
  };
}
