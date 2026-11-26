/** Presentations: where their text is, and what has to follow when it changes. */
import type { Document } from '@xmldom/xmldom';
import type { Issue, ParagraphKind, Place } from '../../types.js';
import { slotUnit, type TextSlot, type Unit } from '../../units.js';
import { setDrawingLanguage } from '../drawingml/paragraph.js';
import { drawingUnits, linkRepeats } from '../drawingml/units.js';
import type { OpenedDocument } from '../format.js';
import { officeLanguage } from '../languages.js';
import { linkCopies } from '../ooxml/copies.js';
import { extractTextSlots, slotKind } from '../ooxml/slots.js';
import { all, ancestor } from '../xml.js';
import { Fitting } from './fit.js';
import { Geometry, isMeta, isTitle, placeholderOf, shapeOf } from './geometry.js';
import { PptxHandler, type Slide } from './handler.js';

const PROPERTIES = 'docProps/core.xml';
const SKIPPED = 'An embedded object on this slide could not be translated.';

/** What kind of text a paragraph on a slide is. */
function slideKind(paragraph: any): ParagraphKind {
  if (ancestor(paragraph, (item) => item.nodeName === 'a:tc')) return 'table';
  const ph = placeholderOf(shapeOf(paragraph));
  if (!ph) return 'box';
  if (isTitle(ph.type) || ph.type === 'subTitle') return 'heading';
  return isMeta(ph.type) ? 'footer' : 'list';
}

interface Where { kind: ParagraphKind | ((paragraph: any) => ParagraphKind); place: (paragraph: any) => Place | null; only?: (paragraph: any) => boolean }

class Presentation {
  readonly file: PptxHandler;
  readonly slides: Slide[];
  /** The paragraphs of units that are one. */
  readonly nodes = new Map<Unit, any>();
  private geometries = new Map<string, Geometry>();
  /** The first slide that shows a layout, master or drawing. */
  readonly firstPage = new Map<string, number>();

  constructor(buffer: Buffer) {
    this.file = new PptxHandler(buffer);
    this.slides = this.file.load();
    for (const { layout, master, number } of this.slides) {
      for (const part of [layout, master]) if (part && !this.firstPage.has(part)) this.firstPage.set(part, number);
    }
  }

  geometryOf(part: string, layout: string | null, master: string | null): Geometry {
    const read = (name: string | null): Document | null => (name ? this.file.readOptional(name) : null);
    if (!this.geometries.has(part)) this.geometries.set(part, new Geometry(read(layout), read(master)));
    return this.geometries.get(part)!;
  }

  private paragraphs(part: string, { kind, place, only }: Where): Unit[] {
    const found = drawingUnits({ part, dom: this.file.dom(part), kind: typeof kind === 'function' ? kind : () => kind, place, only, changed: () => this.file.markChanged(part) });
    for (const { unit, paragraph } of found) this.nodes.set(unit, paragraph);
    return found.map(({ unit }) => unit);
  }

  private slots(part: string, slots: TextSlot[], kind: ParagraphKind, place: (slot: TextSlot) => Place | null): Unit[] {
    return slots.map((slot) => slotUnit({ ...slot, write: (text) => { slot.write(text); this.file.markChanged(part); } }, kind, place(slot)));
  }

  private chart(part: string, place: Place): Unit[] {
    const units = this.slots(part, extractTextSlots(part, this.file.dom(part)), slotKind(part), () => place);
    linkRepeats(units);
    return units;
  }

  /** Slots for elements and attributes that are found one by one. */
  private plain(part: string, nodes: any[], attribute: string | null): TextSlot[] {
    return nodes.flatMap((node, index): TextSlot[] => {
      const text: string = attribute ? node.getAttribute(attribute) ?? '' : node.textContent;
      const write = (translated: string): void => { if (attribute) node.setAttribute(attribute, translated); else node.textContent = translated; };
      return text.trim() ? [{ id: `${part}_t_${index}`, partName: part, text, write }] : [];
    });
  }

  private slideUnits(slide: Slide): Unit[] {
    const { part, number: page, relations } = slide;
    const geometry = this.geometryOf(part, slide.layout, slide.master);
    const dom = this.file.dom(part);
    const targets = (type: string): string[] => relations.filter((item) => item.type === type).map(({ target }) => target).filter((target) => this.file.readOptional(target));
    /** The place of the frame that shows a chart or SmartArt. */
    const framed = (target: string): Place => {
      const ids = new Set(relations.filter((item) => item.target === target).map(({ id }) => id));
      const frame = all(dom, 'p:graphicFrame').find((item) => Array.from(item.getElementsByTagName('*') as any[]).some((node: any) => ['r:id', 'r:dm'].some((name) => ids.has(node.getAttribute(name)))));
      return frame ? geometry.place(frame, page) : { page };
    };
    return [
      ...this.paragraphs(part, { kind: slideKind, place: (paragraph) => geometry.place(paragraph, page) }),
      ...this.slots(part, extractTextSlots(part, dom), 'picture', (slot) => geometry.place(slot.node, page)),
      ...['chart', 'chartEx'].flatMap(targets).flatMap((target) => this.chart(target, framed(target))),
      ...this.smartArt(targets('diagramData'), targets('diagramDrawing'), framed),
      ...targets('notesSlide').flatMap((target) => this.paragraphs(target, { kind: 'note', place: () => ({ page }) })),
      ...targets('comments').flatMap((target) => [
        ...this.paragraphs(target, { kind: 'comment', place: () => ({ page }) }),
        ...this.slots(target, this.plain(target, all(this.file.dom(target), 'p:text'), null), 'comment', () => ({ page })),
      ]),
    ];
  }

  /** SmartArt is stored as a list of points and once more as drawn. */
  private smartArt(data: string[], drawings: string[], framed: (target: string) => Place): Unit[] {
    const points = data.flatMap((target) => this.paragraphs(target, { kind: 'chart', place: () => framed(target) }));
    const drawn = drawings.flatMap((target) => this.paragraphs(target, { kind: 'chart', place: () => null }));
    const waiting = [...points];
    for (const unit of drawn) {
      const index = waiting.findIndex((point) => point.segments.join('\0') === unit.segments.join('\0'));
      if (index < 0) continue;
      [unit.original] = waiting.splice(index, 1);
      unit.copy = true;
    }
    return [...points, ...drawn];
  }

  /** What layouts and masters show on slides: everything but the prompts of placeholders. */
  private designUnits(): Unit[] {
    return [...this.firstPage].flatMap(([part, page]) => {
      if (!this.file.readOptional(part)) return [];
      const geometry = this.geometryOf(part, null, null);
      return this.paragraphs(part, {
        kind: 'design', place: (paragraph) => geometry.place(paragraph, page), only: (paragraph) => shapeOf(paragraph) !== null && placeholderOf(shapeOf(paragraph)) === null,
      });
    });
  }

  units(): Unit[] {
    const { file } = this;
    const sections = Array.from(file.dom(file.main).getElementsByTagName('*') as any).filter((node: any) => node.localName === 'section' && node.hasAttribute('name'));
    const units = [
      ...this.slides.flatMap((slide) => this.slideUnits(slide)),
      ...this.designUnits(),
      ...this.slots(file.main, this.plain(file.main, sections, 'name'), 'properties', () => null),
      ...(file.has(PROPERTIES) && file.readOptional(PROPERTIES) ? this.slots(PROPERTIES, extractTextSlots(PROPERTIES, file.dom(PROPERTIES)), 'properties', () => null) : []),
    ].filter((unit) => unit.segments.length > 0);
    linkCopies(units, this.nodes);
    return units;
  }
}

export function openPptx(buffer: Buffer): OpenedDocument {
  const presentation = new Presentation(buffer);
  const { file, nodes, slides } = presentation;
  const units = presentation.units();

  return {
    units,
    startWriting({ to, wantsRemedy }) {
      const language = officeLanguage(to);
      const owners = new Map(units.flatMap((unit) => (nodes.has(unit) ? [[nodes.get(unit), unit] as const] : [])));
      const fitting = new Fitting(file.slideSize(), file.dom(file.main), owners);
      for (const slide of slides) {
        fitting.addSlide(slide.part, file.dom(slide.part), presentation.geometryOf(slide.part, slide.layout, slide.master));
        for (const { type, target } of slide.relations) if (type === 'diagramDrawing' && file.readOptional(target)) fitting.addDrawing(target, file.dom(target));
      }
      return {
        written(unit, translated) {
          if (!translated || !nodes.has(unit)) return;
          setDrawingLanguage(nodes.get(unit), language);
          file.markChanged(unit.partName);
        },
        finish: () => [
          ...fitting.adjust(wantsRemedy, (part) => file.markChanged(part)),
          ...slides.filter(({ part }) => all(file.dom(part), 'p:oleObj').length > 0)
            .map(({ part }): Issue => ({ code: 'skipped-text', blockId: part, partName: part, source: '', detail: SKIPPED })),
        ],
      };
    },
    toBuffer: () => file.toBuffer(),
  };
}
