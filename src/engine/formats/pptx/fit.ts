/**
 * Finds text that became too long for its place on a slide. A box that is only text grows where
 * there is room. Everything else is reported; whether the text is made smaller, the way the program
 * itself does it, is a person's decision. Heights are estimated before and after. Units: points.
 */
import type { Document } from '@xmldom/xmldom';
import type { Issue } from '../../types.js';
import type { Unit } from '../../units.js';
import { A_NAMESPACE } from '../drawingml/paragraph.js';
import { LineCounter, textWidth } from '../text-metrics.js';
import { all, ancestor, child, elements, number } from '../xml.js';
import { EMU, Geometry, placeholderOf, shapeOf, type Frame, type Rect } from './geometry.js';
import { TextStyles, type TextLook } from './text-style.js';

/** Estimates differ from the program's layout by about this much. */
const TOLERANCE = 1.03;
const LINE_HEIGHT = 1.2;
/** Text is made smaller in these steps, and not below this share of its size or this size. */
const STEP = 0.05;
const SMALLEST_SHARE = 0.6;
const SMALLEST_SIZE = 9;
const REDUCED_LINES = 0.1;
const MOST_REDUCED_LINES = 0.2;

const DETAILS = {
  'text-shrunk': 'The longer text was made smaller so that it fits its place on the slide.',
  'box-grown': 'A text box was enlarged so that the longer text fits.',
  'may-overflow': 'The longer text may not fit its place on the slide.',
} as const;

const STILL_TOO_LONG = 'The text was made smaller, but it may still not fit its place on the slide.';

/** The part of a shape that holds text, where it is not the whole of it: left and right, top and bottom together. */
function unusable(shape: any, width: number, height: number): [width: number, height: number] {
  const preset = child(child(shape, 'p:spPr') ?? child(shape, 'dsp:spPr'), 'a:prstGeom')?.getAttribute('prst') ?? 'rect';
  const least = Math.min(width, height);
  if (/^(?:ellipse|flowChartConnector|cloud|sun|star)/.test(preset)) return [width * 0.29, height * 0.29];
  if (/^(?:triangle|diamond|flowChartDecision)/.test(preset)) return [width * 0.5, height * 0.5];
  if (/^round/.test(preset)) return [least * 0.1, least * 0.1];
  if (/^chevron/.test(preset)) return [Math.min(width * 0.6, least), 0];
  if (/^(?:homePlate|rightArrow|leftArrow)/.test(preset)) return [least * 0.3, 0];
  if (/^(?:hexagon|parallelogram|trapezoid|octagon)/.test(preset)) return [width * 0.25, height * 0.1];
  return [0, 0];
}

interface Scale { size: number; lines: number }

/** The text of one shape and the room it has. */
class TextBody {
  private paragraphs: any[];
  private lookOf: (paragraph: any) => TextLook;
  private bodyPrs: any[];
  readonly scale: Scale;
  readonly autofit: string;
  readonly wraps: boolean;
  private width: number;
  private height: number;
  private columns: number;
  readonly insets: { x: number; y: number };
  readonly vertical: boolean;
  /** The text before it was translated. */
  readonly source: string;
  private before: { height: number; width: number; length: number };

  constructor(readonly part: string, readonly shape: any, readonly txBody: any, readonly frame: Frame, geometry: Geometry, styles: TextStyles, readonly owner: Unit) {
    this.paragraphs = elements(txBody).filter((item) => item.nodeName === 'a:p');
    this.lookOf = styles.of(shape, geometry);
    this.bodyPrs = geometry.chain(shape).map((item) => child(elements(item).find((node) => /:txBody$/.test(node.nodeName)), 'a:bodyPr')).filter(Boolean);
    const fitting = this.bodyPrs.map((bodyPr) => elements(bodyPr).find((item) => /^a:(?:no|norm|sp)Auto[fF]it$/.test(item.nodeName))).find(Boolean) ?? null;
    this.autofit = fitting?.nodeName ?? 'a:noAutofit';
    this.scale = { size: (number(fitting, 'fontScale') ?? 100_000) / 100_000, lines: (number(fitting, 'lnSpcReduction') ?? 0) / 100_000 };
    this.wraps = this.attribute('wrap') !== 'none';
    const vertical = !['', 'horz'].includes(this.attribute('vert'));
    const inset = (name: string, standard: number): number => Number(this.attribute(name) || standard) * EMU;
    const sides = inset('lIns', 91_440) + inset('rIns', 91_440);
    const ends = inset('tIns', 45_720) + inset('bIns', 45_720);
    const [lostWidth, lostHeight] = unusable(shape, frame.width, frame.height);
    this.columns = Math.max(1, Number(this.attribute('numCol') || 1));
    const along = vertical ? frame.height - lostHeight - ends : frame.width - lostWidth - sides;
    const across = vertical ? frame.width - lostWidth - sides : frame.height - lostHeight - ends;
    this.width = Math.max(10, along / this.columns);
    this.height = Math.max(1, across) * this.columns;
    this.insets = { x: sides, y: ends };
    this.vertical = vertical;
    this.before = this.measure();
    this.source = this.paragraphs.map((paragraph) => all(paragraph, 'a:t').map((node) => node.textContent).join('')).join(' ').trim().slice(0, 200);
  }

  private attribute(name: string): string {
    return this.bodyPrs.find((bodyPr) => bodyPr.hasAttribute(name))?.getAttribute(name) ?? '';
  }

  get anchor(): string { return this.attribute('anchor') || 't'; }

  get alignment(): string { return child(this.paragraphs[0], 'a:pPr')?.getAttribute('algn') || 'l'; }

  private sizeOf(run: any, look: TextLook): number {
    const own = number(child(run, 'a:rPr'), 'sz');
    return own === null ? look.size : own / 100;
  }

  /** The size most of the text starts from. */
  get size(): number {
    return Math.max(1, ...this.paragraphs.flatMap((paragraph) => elements(paragraph).filter((item) => item.nodeName === 'a:r').map((run) => this.sizeOf(run, this.lookOf(paragraph)))));
  }

  private measure(scale: Scale = this.scale): { height: number; width: number; length: number } {
    let height = 0;
    let widest = 0;
    this.paragraphs.forEach((paragraph, index) => {
      const look = this.lookOf(paragraph);
      const counter = new LineCounter(this.wraps ? Math.max(10, this.width - look.indent) : Infinity);
      let largest = 0;
      let line = 0;
      for (const item of elements(paragraph)) {
        if (item.nodeName === 'a:br') { counter.newLine(); widest = Math.max(widest, line); line = 0; }
        if (item.nodeName !== 'a:r' && item.nodeName !== 'a:fld') continue;
        const size = this.sizeOf(item, look) * scale.size;
        const text = child(item, 'a:t')?.textContent ?? '';
        if (text) largest = Math.max(largest, size);
        counter.add(text, size * (child(item, 'a:rPr')?.getAttribute('b') === '1' ? 1.06 : 1));
        line += textWidth(text) * size;
      }
      widest = Math.max(widest, line + look.indent);
      const size = largest || (number(child(paragraph, 'a:endParaRPr'), 'sz') ?? look.size * 100) / 100 * scale.size;
      const points = (value: TextLook['before']): number => ('share' in value ? value.share * size * LINE_HEIGHT : value.points * scale.size);
      const lineHeight = 'share' in look.line ? size * LINE_HEIGHT * (look.line.share - scale.lines) : look.line.points * scale.size;
      // Space before the first and after the last paragraph is not text.
      height += counter.lines * lineHeight + (index ? points(look.before) : 0) + (index < this.paragraphs.length - 1 ? points(look.after) : 0);
    });
    return { height, width: widest, length: this.paragraphs.reduce((sum, paragraph) => sum + paragraph.textContent.length, 0) };
  }

  /** How many points are missing now, or 0. Text that was too long before and is not longer now is as its author left it. */
  missing(): number {
    const now = this.measure();
    const [need, was, room] = this.wraps ? [now.height, this.before.height, this.height] : [now.width, this.before.width, this.width];
    if (need <= Math.max(room, was) * TOLERANCE) return 0;
    return (need - Math.max(room, was)) / (this.wraps ? this.columns : 1);
  }

  /** The largest scale at which the text fits, and whether it does at all. */
  fittingScale(): { scale: Scale; fits: boolean } {
    const room = this.wraps ? Math.max(this.height, this.before.height) : Math.max(this.width, this.before.width);
    const least = Math.min(1, Math.max(SMALLEST_SHARE, SMALLEST_SIZE / (this.size * this.scale.size)));
    const lines = Math.min(MOST_REDUCED_LINES, this.scale.lines + REDUCED_LINES);
    for (let share = 1; share >= least - 1e-9; share -= STEP) {
      const scale = { size: this.scale.size * share, lines: share < 1 ? Math.max(lines, this.scale.lines) : this.scale.lines };
      const now = this.measure(scale);
      if ((this.wraps ? now.height : now.width) <= room * TOLERANCE) return { scale, fits: true };
    }
    return { scale: { size: this.scale.size * least, lines }, fits: false };
  }

  shrink({ size, lines }: Scale): void {
    const bodyPr = this.bodyPrs[0];
    for (const item of elements(bodyPr)) if (/^a:(?:no|norm|sp)Auto[fF]it$/.test(item.nodeName)) bodyPr.removeChild(item);
    const fit = bodyPr.ownerDocument.createElementNS(A_NAMESPACE, 'a:normAutofit');
    fit.setAttribute('fontScale', String(Math.round(size * 200) * 500));
    if (lines > 0) fit.setAttribute('lnSpcReduction', String(Math.round(lines * 100_000)));
    const warp = child(bodyPr, 'a:prstTxWarp');
    bodyPr.insertBefore(fit, warp ? warp.nextSibling : bodyPr.firstChild);
  }

  /** Whether the box is nothing but its text, so that its size is free. */
  get isFree(): boolean {
    const spPr = child(this.shape, 'p:spPr');
    const plain = !elements(spPr).some((item) => /^a:(?:solid|grad|blip|patt|grp)Fill$/.test(item.nodeName) || (item.nodeName === 'a:ln' && !child(item, 'a:noFill') && elements(item).length > 0)) && !child(this.shape, 'p:style');
    return Boolean(this.frame.own) && !this.frame.grouped && this.frame.rotation === 0 && !this.vertical && placeholderOf(this.shape) === null
      && (this.autofit === 'a:spAutoFit' || (plain && child(child(this.shape, 'p:nvSpPr'), 'p:cNvSpPr')?.getAttribute('txBox') === '1'));
  }

  /** The box with so many points more, in the direction its text grows. */
  grown(points: number): Rect {
    const { x, y, width, height } = this.frame;
    if (this.wraps) return { x, width, height: height + points, y: y - (this.anchor === 'ctr' ? points / 2 : this.anchor === 'b' ? points : 0) };
    return { y, height, width: width + points, x: x - (this.alignment === 'ctr' ? points / 2 : this.alignment === 'r' ? points : 0) };
  }

  resize({ x, y, width, height }: Rect): void {
    const set = (name: string, values: Record<string, number>): void => {
      for (const [attribute, value] of Object.entries(values)) child(this.frame.own, name).setAttribute(attribute, String(Math.round(value / EMU)));
    };
    set('a:off', { x, y });
    set('a:ext', { cx: width, cy: height });
  }

  /** Shapes with the same key look like a set, and should keep doing so. */
  get key(): string {
    return [Math.round(this.frame.width / 4), Math.round(this.frame.height / 4), this.size, this.scale.size].join();
  }
}

const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;

/** A table, whose rows grow with their text. */
interface TableBody { part: string; owner: Unit; source: string; top: number; before: number; height(): number }

/** What belongs to one slide, or to one drawing. */
interface Sheet { bodies: TextBody[]; tables: TableBody[]; rects: Map<any, Rect> }

export class Fitting {
  private sheets: Sheet[] = [];
  private styles: TextStyles;

  /** `owners`: the units by their paragraph. Make it before anything is written, and add all slides. */
  constructor(private slide: { width: number; height: number }, presentation: Document, private owners: Map<any, Unit>) {
    this.styles = new TextStyles(presentation);
  }

  private ownerOf(node: any): Unit | null {
    return all(node, 'a:p').map((paragraph) => this.owners.get(paragraph)).find((unit): unit is Unit => Boolean(unit)) ?? null;
  }

  private bodiesOf(part: string, dom: Document, name: string, geometry: Geometry): TextBody[] {
    return all(dom, name).flatMap((txBody): TextBody[] => {
      const shape = shapeOf(txBody);
      const frame = shape && geometry.frame(shape);
      const owner = this.ownerOf(txBody);
      return shape && frame && owner ? [new TextBody(part, shape, txBody, frame, geometry, this.styles, owner)] : [];
    });
  }

  addSlide(part: string, dom: Document, geometry: Geometry): void {
    const rects = new Map<any, Rect>();
    for (const name of ['p:sp', 'p:pic', 'p:graphicFrame', 'p:cxnSp']) {
      for (const shape of all(dom, name)) {
        const frame = ancestor(shape, (item) => item.localName === 'Fallback') ? null : geometry.frame(shape);
        if (frame) rects.set(shape, frame);
      }
    }
    const tables = all(dom, 'a:tbl').flatMap((table): TableBody[] => {
      const frame = geometry.frame(shapeOf(table));
      const owner = this.ownerOf(table);
      if (!frame || !owner) return [];
      const height = (): number => this.tableHeight(table, geometry);
      return [{ part, owner, source: all(table, 'a:t')[0]?.textContent.slice(0, 200) ?? '', top: frame.y, before: height(), height }];
    });
    this.sheets.push({ bodies: this.bodiesOf(part, dom, 'p:txBody', geometry), tables, rects });
  }

  /** SmartArt as it was drawn last. */
  addDrawing(part: string, dom: Document): void {
    this.sheets.push({ bodies: this.bodiesOf(part, dom, 'dsp:txBody', new Geometry(null, null)), tables: [], rects: new Map() });
  }

  private tableHeight(table: any, geometry: Geometry): number {
    const widths = elements(child(table, 'a:tblGrid')).map((column) => (number(column, 'w') ?? 0) * EMU);
    const lookOf = this.styles.of(shapeOf(table), geometry);
    return elements(table).filter((item) => item.nodeName === 'a:tr').reduce((total, row) => {
      const cells = elements(row).filter((item) => item.nodeName === 'a:tc');
      const needs = cells.map((cell, index) => {
        if (number(cell, 'rowSpan') || cell.getAttribute('vMerge') === '1' || cell.getAttribute('hMerge') === '1') return 0;
        const tcPr = child(cell, 'a:tcPr');
        const margin = (name: string, standard: number): number => (number(tcPr, name) ?? standard) * EMU;
        const width = widths.slice(index, index + (number(cell, 'gridSpan') ?? 1)).reduce((sum, value) => sum + value, 0) - margin('marL', 91_440) - margin('marR', 91_440);
        const lines = elements(child(cell, 'a:txBody')).filter((item) => item.nodeName === 'a:p').reduce((sum, paragraph) => {
          const look = lookOf(paragraph);
          const counter = new LineCounter(Math.max(10, width));
          let largest = 0;
          for (const item of elements(paragraph)) {
            if (item.nodeName === 'a:br') counter.newLine();
            if (item.nodeName !== 'a:r') continue;
            const size = (number(child(item, 'a:rPr'), 'sz') ?? look.size * 100) / 100;
            largest = Math.max(largest, size);
            counter.add(child(item, 'a:t')?.textContent ?? '', size);
          }
          return sum + counter.lines * (largest || look.size) * LINE_HEIGHT;
        }, 0);
        return lines + margin('marT', 45_720) + margin('marB', 45_720);
      });
      return total + Math.max((number(row, 'h') ?? 0) * EMU, ...needs);
    }, 0);
  }

  /** Call after all translations are in place. `changed` is told the parts that were changed. */
  adjust(wantsRemedy: (blockId: string) => boolean, changed: (part: string) => void): Issue[] {
    return this.sheets.flatMap((sheet) => this.adjustSheet(sheet, wantsRemedy, changed));
  }

  private adjustSheet({ bodies, tables, rects }: Sheet, wantsRemedy: (blockId: string) => boolean, changed: (part: string) => void): Issue[] {
    const issues: Issue[] = [];
    const idOf = ({ owner }: { owner: Unit }): string => (owner.original ?? owner).blockId;
    const report = (code: keyof typeof DETAILS, place: { part: string; owner: Unit; source: string }, more: Partial<Issue> = {}): void => {
      if (!place.owner.copy || place.owner.original) issues.push({ code, blockId: idOf(place), partName: place.part, source: place.source, detail: DETAILS[code], ...more });
    };
    const smaller = new Map<TextBody, Scale>();
    for (const body of bodies) {
      const missing = body.missing();
      if (!missing) continue;
      const wanted = body.grown(missing * TOLERANCE + 1);
      if (body.isFree && this.isFreeRoom(body, wanted, rects)) {
        body.resize(wanted);
        rects.set(body.shape, wanted);
        changed(body.part);
        // A line that simply became longer looks as before.
        if (body.wraps) report('box-grown', body);
        continue;
      }
      const applied = wantsRemedy(idOf(body));
      if (!applied) { report('may-overflow', body, { remedy: 'shrink-text', applied }); continue; }
      const { scale, fits } = body.fittingScale();
      smaller.set(body, scale);
      report(fits ? 'text-shrunk' : 'may-overflow', body, { remedy: 'shrink-text', applied, ...(fits ? {} : { detail: STILL_TOO_LONG }) });
    }
    for (const body of bodies) {
      const set = [...smaller].filter(([other]) => other.key === body.key).map(([, scale]) => scale);
      if (!set.length) continue;
      body.shrink(set.reduce((least, scale) => (scale.size < least.size ? scale : least)));
      changed(body.part);
    }
    const bottom = this.slide.height * EMU;
    for (const table of tables) {
      const now = table.height();
      if (now > table.before + 1 && table.top + now > bottom) report('may-overflow', table);
    }
    return issues;
  }

  /** On the slide, and not over anything that was beside the box before. */
  private isFreeRoom(body: TextBody, wanted: Rect, rects: Map<any, Rect>): boolean {
    const inside = wanted.x >= Math.min(0, body.frame.x) && wanted.y >= Math.min(0, body.frame.y)
      && wanted.x + wanted.width <= Math.max(this.slide.width * EMU, body.frame.x + body.frame.width) && wanted.y + wanted.height <= Math.max(this.slide.height * EMU, body.frame.y + body.frame.height);
    return inside && ![...rects].some(([shape, rect]) => shape !== body.shape && overlaps(wanted, rect) && !overlaps(body.frame, rect));
  }
}
