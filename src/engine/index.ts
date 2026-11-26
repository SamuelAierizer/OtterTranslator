import { judge, flagsOf } from './judge.js';
import { TermList, type Term } from './terms.js';
import type { Recovered } from './recover.js';
import { translateAll, withTerms } from './translate.js';
import { compareLengths, followParagraphs, writeDocument } from './finish.js';
import { openDocument } from './formats/index.js';
import type { Unit } from './units.js';
import { createBackend } from './backends/index.js';
import { verifyTranslations } from './verify/index.js';
import { TranslationBlockedError } from './errors.js';
import type { Issue, IssueCode, ParagraphUpdate, Remedies, TranslateOptions, TranslationReport } from './types.js';

/** Optional second look by a language model. It may only improve: what does not pass is ignored. */
async function review(results: Map<string, Recovered>, terms: TermList, opts: TranslateOptions): Promise<void> {
  opts.onStage?.('reviewing', 75);
  const reviewable = [...results].filter(([, result]) => result.method !== 'source' && result.method !== 'remembered');
  const reviewed = await verifyTranslations(reviewable.map(([source]) => source), reviewable.map(([, result]) => result.text), {
    from: opts.from, to: opts.to, providers: opts.verifyProviders, terms, signal: opts.signal,
    onProgress: (done, total) => opts.onStage?.('reviewing', 75 + Math.round(14 * done / total)),
  });
  reviewable.forEach(([source, result], i) => {
    const verdict = judge(source, reviewed.texts[i], opts);
    if (verdict.accepted) results.set(source, withTerms(source, { ...result, text: verdict.text, flags: verdict.flags }, terms, opts));
  });
}

/**
 * Translate a document, keeping its formatting. This is the single entry point the server and the CLI
 * call: read -> decide what to send -> translate -> judge and recover -> put back -> write.
 */
export async function translateDocument(buffer: Buffer, opts: TranslateOptions): Promise<Buffer> {
  opts.onStage?.('validating', 2);
  if (opts.signal?.aborted) throw new Error('Translation aborted');

  const document = openDocument(buffer);
  const { units } = document;
  const backend =
    opts.backendImpl ?? createBackend(opts.backend ?? process.env.TRANSLATION_BACKEND ?? 'composite', { quota: opts.quota });
  const terms = new TermList(opts.terms ?? []);
  if (terms.size) backend.useTerms?.(terms);
  const all = units.flatMap((unit) => unit.segments);
  opts.onStage?.('translating', 5);
  const results = new Map<string, Recovered>();
  const follow = followParagraphs(units.filter((unit) => !unit.copy), (unit) => unit.segments.map((segment) => results.get(segment)), opts.onParagraphs);
  const { sent, saved } = await translateAll(all, backend, terms, opts, results, follow.publish);

  // Stage 2 is on unless switched off, and does nothing without configured providers.
  if (opts.verify !== false) await review(results, terms, opts);
  compareLengths([...results]);

  opts.onStage?.('reconstructing', 90);
  if (opts.signal?.aborted) throw new Error('Translation aborted');

  const { report, kept } = writeDocument(document, (unit) => unit.segments.map((segment) => results.get(segment)!), {
    from: opts.from, to: opts.to, terms, demo: backend.name === 'identity', byHand: false, remedies: opts.remedies, onProgress: opts.onProgress,
  });
  report.charactersSent = sent;
  report.saved = saved;
  report.charactersReused = Object.values(saved).reduce((sum, value) => sum + value, 0);
  for (const unit of units) if (kept.has(unit) && !unit.copy) opts.onTagMismatch?.(unit.blockId, unit.partName);

  // Isolated failures are tolerable; when nothing at all was translated the "translation" would be
  // the untouched source. Fail loudly.
  if (units.length > 0 && [...results.values()].every((result) => result.method === 'source')) {
    throw new TranslationBlockedError('The translation service returned nothing usable for this document. Please try again later.');
  }

  for (const unit of kept) follow.kept.add(unit);
  follow.publish();
  opts.onReport?.(report);
  opts.onStage?.('writing', 95);
  return document.toBuffer();
}

export interface RebuildOptions {
  from: string;
  to: string;
  /** The paragraphs of an earlier translation of the same document, some of them corrected. */
  paragraphs: ParagraphUpdate[];
  terms?: Term[];
  /** As for `translateDocument`. */
  remedies?: Remedies;
  /** The document was "translated" without a translator. */
  demo?: boolean;
  onReport?: (report: TranslationReport) => void;
  /** As for `translateDocument`: all paragraphs, as they are in the result. */
  onParagraphs?: (updates: ParagraphUpdate[]) => void;
}

/** Writes an earlier translation into its document again, with the corrections. Asks nobody. */
export async function rebuildDocument(buffer: Buffer, opts: RebuildOptions): Promise<Buffer> {
  const document = openDocument(buffer);
  const shown = document.units.filter((unit) => !unit.copy);
  const places = new Map(shown.map((unit, position) => [unit, position]));
  const stored = new Map(opts.paragraphs.map((paragraph) => [paragraph.position, paragraph]));
  const known = new Map<string, Recovered>();
  const bySource = new Map<string, Recovered>();

  const lookUp = (unit: Unit): Recovered[] => {
    const position = places.get(unit.original ?? unit);
    const paragraph = position === undefined ? undefined : stored.get(position);
    const fits = paragraph && paragraph.segments.length === unit.segments.length
      && (unit.original || paragraph.blockId === unit.blockId) && paragraph.segments.every((segment, i) => segment.source === unit.segments[i]);
    return unit.segments.map((source, i): Recovered => {
      const target = fits ? paragraph.segments[i].target : null;
      const byHand = paragraph?.state === 'edited';
      const key = `${byHand}\0${source}\0${target}`;
      const same = known.get(key);
      if (same) return same;
      // A copy that belongs to no shown text reads like the first text it is the same as.
      if (target === null && unit.copy && bySource.has(source)) return bySource.get(source)!;
      const result: Recovered = target === null ? { text: source, method: 'source', flags: [], reason: null }
        : { text: target, method: byHand ? 'edited' : 'direct', flags: flagsOf(source, target, opts.to), reason: null };
      known.set(key, result);
      if (target !== null && !bySource.has(source)) bySource.set(source, result);
      return result;
    });
  };
  const resolved = new Map<Unit, Recovered[]>();
  for (const unit of [...shown, ...document.units.filter((item) => item.copy)]) resolved.set(unit, lookUp(unit));
  compareLengths([...known].map(([key, result]) => [key.split('\0')[1], result]));

  const follow = followParagraphs(shown, (unit) => resolved.get(unit)!, opts.onParagraphs);
  const { report, kept } = writeDocument(document, (unit) => resolved.get(unit)!, {
    from: opts.from, to: opts.to, terms: new TermList(opts.terms ?? []), demo: opts.demo ?? false, byHand: true, remedies: opts.remedies,
  });
  for (const unit of kept) follow.kept.add(unit);
  follow.publish();
  opts.onReport?.(report);
  return document.toBuffer();
}

/**
 * A document and its translation, paragraph by paragraph, for translations made before paragraphs
 * were kept. They can be read and found on the pages, not corrected.
 */
export function pairDocuments(input: Buffer, output: Buffer): ParagraphUpdate[] {
  const translated = new Map(openDocument(output).units.map((unit) => [unit.blockId, unit]));
  return openDocument(input).units.filter((unit) => !unit.copy).map((unit, position) => {
    const source = unit.read(unit.segments);
    const other = translated.get(unit.blockId);
    return {
      position, blockId: unit.blockId, partName: unit.partName, kind: unit.kind, source,
      target: other ? other.read(other.segments) : source, state: 'done', segments: [], marks: {}, place: unit.place,
    };
  });
}

export type { Issue, IssueCode, TranslationReport };
