/**
 * Core type definitions for the DOCX Translation Pipeline
 */

import type { ChatProvider as VerifyProvider } from './verify/provider.js';
import type { TranslationBackend } from './backend.js';
import type { Term } from './terms.js';

export type { VerifyProvider };

export interface TranslationBlock {
  id: string;
  text: string;
  partName: string;
  wpNode: any; // w:p paragraph node from XML DOM
  /** Tag id -> metadata: fN -> w:rPr, hN -> container, oN -> preserved run; BREAKS_KEY -> original breaks. */
  styleMap: Map<string, any>;
}

/** Something a person should look at in an accepted translation. */
export type FlagCode = 'untranslated' | 'shortened' | 'lengthened' | 'numbers-changed';

export type IssueCode = FlagCode
  /** No safe translation was obtained; the text is still in the source language. */
  | 'kept-source'
  /** A fixed-size box or row was enlarged so that longer text is not cut off. */
  | 'box-grown'
  /** Longer text may not fit, and the box could not be enlarged safely. */
  | 'may-overflow'
  /** Longer text was made smaller so that it fits its place. */
  | 'text-shrunk'
  /** Readable content this engine cannot translate. */
  | 'skipped-text'
  /** A prescribed word does not appear in the translation. */
  | 'term-missing';

/** Changes to the layout that are a person's decision. */
export type Remedy = 'shrink-text' | 'widen-column';

/** For which places a remedy was chosen, by their `target` or block id. */
export type Remedies = 'all' | readonly string[];

export interface Issue {
  code: IssueCode;
  /** `TranslationBlock.id`, or the part name when no single paragraph applies. */
  blockId: string;
  partName: string;
  /** Visible source text, at most 200 characters. */
  source: string;
  /** One plain sentence for the person. */
  detail: string;
  /** What can be done about it, if someone decides so. */
  remedy?: Remedy;
  /** Whether that was done. */
  applied?: boolean;
  /** What the remedy is for, when that is not the place itself. */
  target?: string;
  /** The prescribed wording, for `term-missing`. */
  term?: { source: string; target: string };
}

/** Characters that were not sent, by the reason. */
export interface Savings {
  /** The same text again in this document. */
  repeats: number;
  /** The same text in an earlier document or attempt. */
  memory: number;
  /** Sentences known from other texts. */
  sentences: number;
  /** The same text with other numbers. */
  numbers: number;
  /** Written or approved by a person. */
  remembered: number;
  /** Phrases that several people had translated. */
  shared: number;
}

export interface TranslationReport {
  paragraphs: number;
  translated: number;
  keptSource: number;
  charactersSent: number;
  /** Characters that did not have to be sent. */
  charactersReused: number;
  /** Why not; adds up to `charactersReused`. */
  saved: Savings;
  /** In document order. */
  issues: Issue[];
}

export type ParagraphKind = 'paragraph' | 'heading' | 'list' | 'table' | 'box' | 'header' | 'footer' | 'note' | 'comment' | 'picture' | 'chart' | 'properties' | 'design' | 'cell' | 'sheet';

/** What a marker in a segment stands for, as a person would call it. */
export type Mark =
  | { kind: 'format'; bold?: true; italic?: true; underline?: true; strike?: true; raised?: true; lowered?: true; marked?: true; color?: string }
  | { kind: 'field' | 'text'; text: string }
  | { kind: 'link' | 'inserted' | 'area' | 'picture' | 'note' | 'object' };

/** A piece of a paragraph that was translated on its own. */
export interface Segment {
  /** With markers. */
  source: string;
  /** With markers; null while it is waiting or when the original was kept. */
  target: string | null;
}

/** Where something is shown, for formats that fix it. In points from the top left corner. */
export interface Place {
  /** Page, slide or sheet, from 1. */
  page: number;
  /** The box it stands in; without one, somewhere on the page. */
  box?: { x: number; y: number; width: number; height: number };
  /** For workbooks: the sheet, by its original name, and the cell. `page` counts sheets then. */
  sheet?: string;
  cell?: string;
}

/** One paragraph as a person following the translation sees it. */
export interface ParagraphUpdate {
  /** Place in the document's reading order. */
  position: number;
  blockId: string;
  partName: string;
  kind: ParagraphKind;
  source: string;
  /** Null while it is waiting. */
  target: string | null;
  /** `kept`: no safe translation was obtained, at least for a part of it. `edited`: corrected by hand. */
  state: 'waiting' | 'done' | 'kept' | 'edited';
  /** Empty when the paragraph can be read but not corrected. */
  segments: Segment[];
  /** By marker id. */
  marks: Record<string, Mark>;
  /** Null when only the renderer knows. */
  place: Place | null;
}

/** Accepted translations, kept so that a job that failed halfway does not pay for them again. */
/** Only asked and told about texts of one sentence; decides itself which of them are phrases. */
export interface SharedPhrases {
  get(text: string): Promise<string | undefined>;
  offer(text: string, translation: string): Promise<void>;
}

export interface TranslationMemory {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
}

/**
 * Persistence for free-tier character budgets, injected by the caller.
 *
 * The engine deliberately does not know how this is stored: the CLI and server supply
 * SQLite-backed budgets; library callers may supply another store. Usage is bucketed by
 * calendar-month key (see `currentMonth`), which is what makes the monthly reset automatic.
 */
export interface QuotaStore {
  reserveUsage?(provider: string, month: string, characters: number, limit: number): Promise<boolean>;
  getUsage(provider: string, month: string): Promise<number>;
  addUsage(provider: string, month: string, characters: number): Promise<void>;
}

export interface TranslateOptions {
  from: string;
  to: string;
  /** Backend name passed to `createBackend`; defaults to the quota-routed composite. */
  backend?: string;
  /** A ready-made backend, used in place of `backend`. Lets tests drive the pipeline offline. */
  backendImpl?: TranslationBackend;
  /** Set false to skip the stage-2 LLM review pass. It is otherwise on, and fails open. */
  verify?: boolean;
  /** Review providers; defaults to Cerebras then Groq, built from the environment. */
  verifyProviders?: VerifyProvider[];
  /**
   * Where free-tier character usage is recorded. Defaults to an in-memory store, which resets on
   * process start — a long-running service must inject a persistent one.
   */
  quota?: QuotaStore;
  /**
   * Called once for each paragraph in which some text kept the source language because no safe
   * translation was obtained. `onReport` says which text and why.
   */
  onTagMismatch?: (blockId: string, partName: string) => void;
  /** Places whose offered remedy is to be taken. None unless said. */
  remedies?: Remedies;
  /** Called once, just before the result is returned. */
  onReport?: (report: TranslationReport) => void;
  memory?: TranslationMemory;
  /** Short phrases that are the same for everyone. */
  shared?: SharedPhrases;
  /** Prescribed wording, the most important first. */
  terms?: Term[];
  /** Translations a person wrote or approved. Asked with the neutral form of a sentence (`neutralSentence`). */
  sentences?: { get(text: string): Promise<string | undefined> };
  /** Called with all paragraphs first, then with those that have something new. */
  onParagraphs?: (updates: ParagraphUpdate[]) => void;
  onStage?: (stage: string, percent: number) => void;
  onProgress?: (done: number, total: number, part: string) => void;
  signal?: AbortSignal;
}
