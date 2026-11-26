/** Workbooks: where their text is, and everything that must follow when it changes. */
import { DOMParser, XMLSerializer, type Document } from '@xmldom/xmldom';
import type { Issue, ParagraphKind, Place } from '../../types.js';
import { markedUnit, slotUnit, type TextSlot, type Unit } from '../../units.js';
import { setDrawingLanguage } from '../drawingml/paragraph.js';
import { drawingUnits, linkRepeats } from '../drawingml/units.js';
import type { OpenedDocument } from '../format.js';
import { officeLanguage } from '../languages.js';
import { extractTextSlots, slotKind } from '../ooxml/slots.js';
import { allByLocalName, elements } from '../xml.js';
import { Consistency } from './consistency.js';
import { listItems, textsIn } from './formula.js';
import { XlsxHandler, type SheetInfo } from './handler.js';
import { describeHeader, readSection, sectionsOf, shownInHeader, writeSection } from './headers.js';
import { describeRichText, plainText, readRichText, S_NAMESPACE, shownInRichText, writeRichText } from './rich-text.js';
import { encode } from './scan.js';
import { Sheet, type Cell } from './sheet.js';
import { Widths } from './widths.js';

const PROPERTIES = 'docProps/core.xml';
const NAMES_KEPT = 'The names of the sheets were left as they are, because formulas in this workbook build references from them.';

export interface LoadedSheet extends SheetInfo { sheet: Sheet | null }

/** The words of a number format stand in quotes. */
const QUOTED = /"([^"]*)"/g;

export class Workbook {
  readonly file: XlsxHandler;
  readonly sheets: LoadedSheet[];
  /** The shared texts. */
  readonly strings: any[];
  readonly stringsPart: string | null;
  /** Texts of formulas and lists that are not the text of a cell, with their translation once there is one. */
  readonly literals = new Map<string, string>();
  /** New names of sheets, by their old ones, as translated. */
  readonly sheetNames = new Map<string, string>();
  readonly buildsReferences: boolean;
  /** What each cell text was and is. */
  readonly texts = new Map<Unit, { before: string; after: () => string }>();
  /** Inline texts, parsed; written back into their sheet at the end. */
  readonly inline = new Map<Cell, { sheet: Sheet; node: any; changed: boolean }>();
  readonly paragraphs = new Map<Unit, any>();
  /** The first cell of each unit that is one, for its column's width. */
  readonly cells = new Map<Unit, { sheet: LoadedSheet; cell: Cell }>();

  constructor(buffer: Buffer) {
    this.file = new XlsxHandler(buffer);
    this.sheets = this.file.load().map((info): LoadedSheet => ({ ...info, sheet: info.hasCells ? this.readSheet(info.part) : null }));
    this.stringsPart = this.file.related(this.file.main, 'sharedStrings');
    this.strings = this.stringsPart ? elements(this.file.read(this.stringsPart).documentElement).filter((item) => item.localName === 'si') : [];
    const formulas = this.sheets.flatMap(({ sheet }) => (sheet ? [...sheet.formulas, ...sheet.cells.flatMap(({ formula }) => formula ?? [])] : []));
    this.buildsReferences = [...formulas.map(({ text }) => text), ...allByLocalName(this.file.dom(this.file.main), 'definedName').map((node) => node.textContent as string)].some((text) => /\bINDIRECT\s*\(/i.test(text));
  }

  private readSheet(part: string): Sheet {
    try {
      return new Sheet(this.file.text(part));
    } catch (error) {
      throw (error as Error).message === 'The XML is damaged' ? this.file.damaged() : error;
    }
  }

  private richUnit(container: any, blockId: string, partName: string, kind: ParagraphKind, place: Place, changed: () => void): Unit {
    const { text, styleMap } = readRichText(container);
    return markedUnit({
      blockId, partName, kind, place, text, styleMap,
      shown: (id) => shownInRichText(styleMap.get(id)),
      describe: (id) => describeRichText(id, styleMap.get(id)),
      put: (result) => { writeRichText(container, result, styleMap); changed(); },
    });
  }

  private slot(part: string, id: string, text: string, kind: ParagraphKind, place: Place | null, write: (text: string) => void): Unit {
    return slotUnit({ id: `${part}_t_${id}`, partName: part, text, write }, kind, place);
  }

  private slots(part: string, slots: TextSlot[], kind: ParagraphKind, place: Place | null): Unit[] {
    return slots.map((slot) => slotUnit({ ...slot, write: (text) => { slot.write(text); this.file.markChanged(part); } }, kind, place));
  }

  private cellUnits(loaded: LoadedSheet, seen: Set<number>): Unit[] {
    const { sheet, part, name, number: page } = loaded;
    return sheet!.cells.flatMap((cell): Unit[] => {
      const place: Place = { page, sheet: name, cell: cell.address };
      const add = (container: any, blockId: string, partName: string, changed: () => void): Unit[] => {
        const before = plainText(container);
        const unit = this.richUnit(container, blockId, partName, 'cell', place, changed);
        if (!unit.segments.length) return [];
        this.texts.set(unit, { before, after: () => plainText(container) });
        this.cells.set(unit, { sheet: loaded, cell });
        return [unit];
      };
      if (cell.inline) {
        const node = parseInline(cell.inline.text);
        if (!node) return [];
        const entry = { sheet: sheet!, node, changed: false };
        this.inline.set(cell, entry);
        return add(node, `${part}_c_${cell.address}`, part, () => { entry.changed = true; });
      }
      if (cell.index === null || seen.has(cell.index) || !this.strings[cell.index]) return [];
      seen.add(cell.index);
      return add(this.strings[cell.index], `${this.stringsPart}_s_${cell.index}`, this.stringsPart!, () => this.file.markChanged(this.stringsPart!));
    });
  }

  /** Texts that formulas show and lists offer, unless a cell says the same. */
  private literalUnits({ sheet, part, name, number: page }: LoadedSheet, known: Set<string>): Unit[] {
    const literal = (text: string, place: Place): Unit[] => {
      if (known.has(text) || this.literals.has(text)) return [];
      this.literals.set(text, text);
      return [this.slot(part, `l${this.literals.size}`, text, 'cell', place, (translated) => { this.literals.set(text, translated); })];
    };
    return [
      ...sheet!.cells.flatMap(({ formula, address }) => (formula ? textsIn(formula.text).flatMap((text) => literal(text, { page, sheet: name, cell: address })) : [])),
      ...sheet!.formulas.flatMap(({ text }) => listItems(text)?.flatMap((item) => literal(item, { page, sheet: name })) ?? []),
    ];
  }

  /** Links and advice at cells, and what is printed above and below. */
  private otherUnits({ sheet, part, name, number: page }: LoadedSheet): Unit[] {
    const place: Place = { page, sheet: name };
    const attributes = (tag: string, names: string[]): Unit[] => sheet!.tagsOf(tag).flatMap((item, index) => names.flatMap((attribute) => {
      const text = item.get(attribute);
      return text ? [this.slot(part, `${tag}${index}${attribute}`, text, 'cell', { ...place, cell: (item.get('ref') ?? item.get('sqref') ?? '').match(/^[A-Z]+\d+/)?.[0] }, (translated) => item.set(attribute, translated))] : [];
    }));
    const headers = sheet!.headers.flatMap((header, index) => {
      const sections = sectionsOf(header.text);
      return sections.map((section, i) => {
        const { text, styleMap } = readSection(section);
        return markedUnit({
          blockId: `${part}_h_${index}_${i}`, partName: part, kind: /Header$/.test(header.name) ? 'header' : 'footer', place, text, styleMap,
          shown: (id) => shownInHeader(styleMap.get(id)),
          describe: (id) => describeHeader(styleMap.get(id)),
          put: (result) => { sections[i] = writeSection(result, styleMap); this.headers.set(header, { sheet: sheet!, sections }); },
        });
      });
    });
    return [...attributes('hyperlink', ['display', 'tooltip']), ...attributes('dataValidation', ['promptTitle', 'prompt', 'errorTitle', 'error']), ...headers];
  }

  /** Headers that were changed, with their sections. */
  readonly headers = new Map<{ start: number; end: number }, { sheet: Sheet; sections: string[] }>();

  private drawingUnits(loaded: LoadedSheet): Unit[] {
    const { file } = this;
    const place: Place = { page: loaded.number, sheet: loaded.name };
    const targets = (type: string): string[] => loaded.relations.filter((item) => item.type === type).map(({ target }) => target).filter((target) => file.readOptional(target));
    return [
      ...targets('drawing').flatMap((part) => {
        const shapes = drawingUnits({ part, dom: file.dom(part), kind: () => 'box', place: () => place, changed: () => file.markChanged(part) });
        for (const { unit, paragraph } of shapes) this.paragraphs.set(unit, paragraph);
        const charts = file.relations(part).filter(({ type, target }) => /^chart(?:Ex)?$/.test(type) && file.readOptional(target)).flatMap(({ target }) => this.slots(target, extractTextSlots(target, file.dom(target)), slotKind(target), place));
        const smartArt = file.relations(part).filter(({ type, target }) => /^diagram(?:Data|Drawing)$/.test(type) && file.readOptional(target))
          .flatMap(({ target }) => this.slots(target, extractTextSlots(target, file.dom(target)), slotKind(target), place));
        return [...shapes.map(({ unit }) => unit), ...this.slots(part, extractTextSlots(part, file.dom(part)), 'picture', place), ...charts, ...smartArt];
      }),
      ...targets('comments').flatMap((part) => allByLocalName(file.dom(part), 'comment').flatMap((comment, index) => {
        const text = elements(comment).find((item) => item.localName === 'text');
        return text ? [this.richUnit(text, `${part}_c_${index}`, part, 'comment', { ...place, cell: comment.getAttribute('ref') ?? undefined }, () => file.markChanged(part))] : [];
      })),
      ...targets('threadedComment').flatMap((part) => allByLocalName(file.dom(part), 'text').map((node, index) => (
        this.slot(part, String(index), node.textContent, 'comment', { ...place, cell: node.parentNode.getAttribute('ref') ?? undefined }, (text) => { node.textContent = text; file.markChanged(part); })))),
    ];
  }

  private formatUnits(): Unit[] {
    const part = this.file.related(this.file.main, 'styles');
    if (!part || !this.file.readOptional(part)) return [];
    return allByLocalName(this.file.dom(part), 'numFmt').flatMap((node, index) => {
      const code: string = node.getAttribute('formatCode') ?? '';
      return [...code.matchAll(QUOTED)].map(([, text], i) => this.slot(part, `${index}q${i}`, text, 'properties', null, (translated) => {
        let at = -1;
        node.setAttribute('formatCode', (node.getAttribute('formatCode') as string).replace(QUOTED, (match: string) => (++at === i ? `"${translated.replace(/"/g, '')}"` : match)));
        this.file.markChanged(part);
      }));
    });
  }

  units(): Unit[] {
    const { file } = this;
    const seen = new Set<number>();
    const cells = new Map(this.sheets.map((loaded) => [loaded, loaded.sheet ? this.cellUnits(loaded, seen) : []]));
    const known = new Set([...this.texts.values()].map(({ before }) => before));
    const units = [
      ...this.sheets.flatMap((loaded) => [
        ...(this.buildsReferences ? [] : [this.slot(file.main, `n${loaded.number}`, loaded.name, 'sheet', { page: loaded.number, sheet: loaded.name }, (name) => { this.sheetNames.set(loaded.name, name); })]),
        ...cells.get(loaded)!,
        ...(loaded.sheet ? [...this.literalUnits(loaded, known), ...this.otherUnits(loaded)] : []),
        ...this.drawingUnits(loaded),
      ]),
      ...this.formatUnits(),
      ...(file.has(PROPERTIES) && file.readOptional(PROPERTIES) ? this.slots(PROPERTIES, extractTextSlots(PROPERTIES, file.dom(PROPERTIES)), 'properties', null) : []),
    ].filter((unit) => unit.segments.length > 0);
    // Charts and links repeat the text of cells; number formats repeat each other.
    linkRepeats(units.filter((unit) => this.cells.has(unit) || unit.kind === 'chart' || /_t_hyperlink\d+display$/.test(unit.blockId)));
    linkRepeats(units.filter((unit) => unit.kind === 'properties'));
    return units;
  }
}

function parseInline(xml: string): any {
  const prefix = xml.match(/^<([\w.-]+):is/)?.[1];
  try {
    const dom: Document = new DOMParser({ onError: (level) => { if (level !== 'warning') throw new Error('damaged'); } })
      .parseFromString(`<wrap xmlns="${S_NAMESPACE}"${prefix ? ` xmlns:${prefix}="${S_NAMESPACE}"` : ''}>${xml}</wrap>`, 'text/xml');
    return elements(dom.documentElement)[0];
  } catch { return null; }
}

/** The element as it stood, without the namespaces its sheet declares. */
const serializeInline = (node: any): string => new XMLSerializer().serializeToString(node).replace(new RegExp(`\\sxmlns(?::[\\w.-]+)?="${S_NAMESPACE}"`, 'g'), '');

export function openXlsx(buffer: Buffer): OpenedDocument {
  const workbook = new Workbook(buffer);
  const { file } = workbook;
  const units = workbook.units();

  return {
    units,
    startWriting({ to, wantsRemedy }) {
      const language = officeLanguage(to);
      const widths = new Widths(workbook);
      return {
        written(unit, translated) {
          const paragraph = workbook.paragraphs.get(unit);
          if (!translated || !paragraph) return;
          setDrawingLanguage(paragraph, language);
          file.markChanged(unit.partName);
        },
        finish() {
          const doubtful = new Consistency(workbook).apply();
          const issues = widths.adjust(wantsRemedy);
          for (const [span, { sheet, sections }] of workbook.headers) sheet.replace(span, encode(sections.join('')));
          for (const [cell, { sheet, node, changed }] of workbook.inline) if (changed) sheet.replace(cell.inline!, serializeInline(node));
          for (const { part, sheet } of workbook.sheets) {
            const xml = sheet?.changed();
            if (xml) file.setText(part, xml);
          }
          const kept: Issue[] = workbook.buildsReferences ? [{ code: 'skipped-text', blockId: file.main, partName: file.main, source: workbook.sheets.map(({ name }) => name).join(', ').slice(0, 200), detail: NAMES_KEPT }] : [];
          return [...issues, ...doubtful, ...kept];
        },
      };
    },
    toBuffer: () => file.toBuffer(),
  };
}
