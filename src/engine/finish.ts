/** Puts translations into an opened document, and says what a person should look at. */
import { visibleText } from './judge.js';
import { noSavings } from './translate.js';
import type { TermList } from './terms.js';
import type { Recovered } from './recover.js';
import type { OpenedDocument } from './formats/format.js';
import type { Unit } from './units.js';
import type { FlagCode, Issue, ParagraphUpdate, Remedies, TranslateOptions, TranslationReport } from './types.js';

const DETAILS: Record<FlagCode | 'kept-source', string> = {
  'kept-source': 'No safe translation was obtained, so the original text was kept.',
  untranslated: 'The translation is the same as the original.',
  shortened: 'The translation is much shorter than the original.',
  lengthened: 'The translation is much longer than the original.',
  'numbers-changed': 'A number differs between the original and the translation.',
};

/** Texts shorter than this vary too much in length to say anything. */
const COMPARABLE_LENGTH = 30;
/** Comparable texts needed before a document has a usual ratio. */
const COMPARABLE_COUNT = 10;

/**
 * How much longer or shorter a translation usually is depends on the languages. With enough text
 * the document itself shows it, which is a better yardstick than the judge's fixed one.
 */
export function compareLengths(results: Array<[source: string, result: Recovered]>): void {
  const ratios = results.flatMap(([source, result]) => {
    const length = visibleText(source).length;
    return length < COMPARABLE_LENGTH || result.method === 'source' ? [] : [{ result, ratio: visibleText(result.text).length / length }];
  });
  if (ratios.length < COMPARABLE_COUNT) return;
  const usual = ratios.map(({ ratio }) => ratio).sort((a, b) => a - b)[Math.floor(ratios.length / 2)];
  const order: FlagCode[] = ['untranslated', 'shortened', 'lengthened', 'numbers-changed'];
  for (const { result, ratio } of ratios) {
    const flags = new Set<FlagCode>(result.flags.filter((flag) => flag !== 'shortened' && flag !== 'lengthened'));
    if (ratio < usual * 0.65) flags.add('shortened');
    if (ratio > usual * 1.6) flags.add('lengthened');
    result.flags = order.filter((flag) => flags.has(flag));
  }
}

/** What is known about the segments of a place so far. */
export type Resolve = (unit: Unit) => Array<Recovered | undefined>;

/** Tells a listener about every paragraph, and again whenever there is something new about it. */
export function followParagraphs(units: Unit[], resolve: Resolve, listener: TranslateOptions['onParagraphs']): { publish: () => void; kept: Set<Unit> } {
  const kept = new Set<Unit>();
  if (!listener) return { publish: () => {}, kept };
  const shown = units.map((unit, position): ParagraphUpdate => ({
    position, blockId: unit.blockId, partName: unit.partName, kind: unit.kind, source: unit.read(unit.segments), target: null, state: 'waiting',
    segments: unit.segments.map((source) => ({ source, target: null })), marks: unit.marks, place: unit.place,
  }));
  listener(shown);
  return {
    kept,
    publish(): void {
      const updates = units.flatMap((unit, position): ParagraphUpdate[] => {
        const found = resolve(unit);
        if (found.some((result) => !result)) return [];
        const recovered = found as Recovered[];
        const target = unit.read(recovered.map((result) => result.text));
        const state = kept.has(unit) || recovered.some((result) => result.method === 'source') ? 'kept'
          : recovered.some((result) => result.method === 'edited') ? 'edited' : 'done';
        if (shown[position].target === target && shown[position].state === state) return [];
        const segments = unit.segments.map((source, i) => ({ source, target: recovered[i].method === 'source' ? null : recovered[i].text }));
        shown[position] = { ...shown[position], target, state, segments };
        return [shown[position]];
      });
      if (updates.length) listener(updates);
    },
  };
}

export interface FinishOptions {
  from: string;
  to: string;
  terms: TermList;
  /** The result is the source on purpose: nothing is worth pointing out. */
  demo: boolean;
  /** Translations are a person's: formatting may have been left out. */
  byHand: boolean;
  remedies?: Remedies;
  onProgress?: (done: number, total: number, part: string) => void;
}

/** Writes every place and returns the report, without the numbers only the caller knows, and the places that kept their source. */
export function writeDocument(document: OpenedDocument, resolve: (unit: Unit) => Recovered[], options: FinishOptions): { report: TranslationReport; kept: Set<Unit> } {
  const { units } = document;
  const writing = document.startWriting({
    from: options.from, to: options.to, wantsRemedy: (blockId) => options.remedies === 'all' || Boolean(options.remedies?.includes(blockId)),
  });
  const report: TranslationReport = {
    paragraphs: units.filter((unit) => !unit.copy).length, translated: 0, keptSource: 0, charactersSent: 0, charactersReused: 0, saved: noSavings(), issues: [],
  };
  const keptUnits = new Set<Unit>();
  const issuesOf = new Map<Unit, Issue[]>();
  // Backwards: a text box inside a drawing must be finished before the paragraph that holds the
  // drawing is rebuilt around a copy of it.
  for (const unit of [...units].reverse()) {
    const issues: Issue[] = [];
    const add = (code: Issue['code'], source: string, detail: string, more: Partial<Issue> = {}): void => {
      issues.push({ code, blockId: unit.blockId, partName: unit.partName, source: visibleText(source).trim().slice(0, 200), detail, ...more });
    };
    const recovered = resolve(unit);
    const written = unit.write(recovered.map((result) => result.text), options.byHand);
    const told = new Set<string>();
    recovered.forEach((result, i) => {
      if (!written || result.method === 'source') { add('kept-source', unit.segments[i], DETAILS['kept-source']); return; }
      if (options.demo && result.method !== 'edited') return;
      for (const flag of result.flags) add(flag, unit.segments[i], DETAILS[flag]);
      // A sentence that was approved as a whole is not taken apart again.
      if (result.method === 'remembered') return;
      for (const term of options.terms.missing(unit.segments[i], result.text)) {
        if (told.has(term.source)) continue;
        told.add(term.source);
        add('term-missing', unit.segments[i], `The prescribed wording does not appear: “${term.source}” should be “${term.target}”.`, { term: { source: term.source, target: term.target } });
      }
    });
    const kept = issues.some((issue) => issue.code === 'kept-source');
    if (!unit.copy) report[kept ? 'keptSource' : 'translated']++;
    if (kept) keptUnits.add(unit);
    writing.written(unit, written && recovered.some((result) => result.method !== 'source'));
    issuesOf.set(unit, issues);
    options.onProgress?.(issuesOf.size, units.length, unit.partName);
  }
  const further = writing.finish();
  const shown = units.filter((unit) => !unit.copy);
  const places = new Set(shown.map((unit) => unit.blockId));
  report.issues = [
    ...shown.flatMap((unit) => [...issuesOf.get(unit)!, ...further.filter((issue) => issue.blockId === unit.blockId)]),
    ...further.filter((issue) => !places.has(issue.blockId)),
  ];
  return { report, kept: keptUnits };
}
