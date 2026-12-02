import { bytes, plural } from '@/lib/format';
import type { FileFormat } from '@/lib/session';

export interface Job {
  id: string;
  /** Whose key pays: a service's id for the own one, null for the shared budget. */
  revision?: number;
  budget?: string | null;
  status: 'queued' | 'running' | 'done' | 'failed' | 'blocked' | 'quota_exhausted';
  stage: string;
  progress: number;
  retained_blocks: number;
  issues: number;
  original_name: string;
  /** Id of its file format. */
  format: string;
  from_lang: string;
  to_lang: string;
  error_message: string | null;
  created_at: string;
  expires_at: string;
  /** Bytes of all its files. */
  size: number;
  /** Paragraphs corrected by hand. */
  corrections: number;
  /** Corrections are being written into the document. */
  updating: boolean;
  completed_at: string | null;
}

/** Where something is shown, in points from the top left corner of its page. */
export interface Place { page: number; box?: { x: number; y: number; width: number; height: number }; /** For workbooks: the sheet, by its original name, and the cell. */ sheet?: string; cell?: string }

export interface Paragraph {
  position: number;
  blockId: string;
  /** Its anchor in the rendered pages, if it has one. */
  anchor: string | null;
  kind: string;
  source: string;
  target: string | null;
  state: 'waiting' | 'done' | 'kept' | 'edited';
  /** Whether it can be corrected, or only read. */
  editable: boolean;
  /** Slides say where their text stands; for other documents the rendered pages do. */
  place: Place | null;
}

export type IssueCode = 'untranslated' | 'shortened' | 'lengthened' | 'numbers-changed' | 'kept-source' | 'box-grown' | 'may-overflow' | 'skipped-text' | 'term-missing' | 'text-shrunk';
export type Remedy = 'shrink-text' | 'widen-column';
export const REMEDIES: Record<Remedy, string> = { 'shrink-text': 'Make the text smaller', 'widen-column': 'Make the column wider' };
export interface Issue {
  /** The same as long as the place and the problem are. */
  key: string;
  code: IssueCode;
  blockId: string;
  partName: string;
  source: string;
  detail: string;
  checked: boolean;
  /** What can be done about it, and whether that was done. */
  remedy?: Remedy;
  applied?: boolean;
  /** What the remedy is for, when that is not the place itself. */
  target?: string;
  term?: { source: string; target: string };
}

export type Tone = 'neutral' | 'primary' | 'check' | 'kept' | 'destructive';

export const isActive = (job: Pick<Job, 'status'>): boolean => job.status === 'queued' || job.status === 'running';
export const canRetry = (job: Pick<Job, 'status' | 'stage'>): boolean => job.stage === 'export_failed' || ['failed', 'blocked', 'quota_exhausted'].includes(job.status);

const STAGES: Record<string, string> = { validate: 'Reading', inspect: 'Inspecting', normalize: 'Preparing', translate: 'Translating', rebuild: 'Rebuilding', export: 'Exporting', preflight: 'Checking', queued: 'Starting', validating: 'Reading', translating: 'Translating', reviewing: 'Reviewing', reconstructing: 'Rebuilding', writing: 'Saving' };

export function describeStatus(job: Job): { text: string; tone: Tone } {
  if (job.status === 'queued') return { text: 'Waiting', tone: 'neutral' };
  if (job.status === 'running') {
    const stage = STAGES[job.stage] ?? 'Working';
    return { text: job.stage === 'translating' ? `${stage} ${job.progress}%` : stage, tone: 'primary' };
  }
  if (job.status === 'done') return job.issues ? { text: `${job.issues} to check`, tone: 'check' } : { text: 'Ready', tone: 'neutral' };
  return { text: job.status === 'quota_exhausted' ? 'Out of budget' : 'Failed', tone: 'destructive' };
}

/** Endings of files that a program can save in a format that can be translated. */
const RELATED: Record<string, RegExp> = { docx: /\.(?:doc|docm|dotx?|odt|rtf)$/i, pptx: /\.(?:ppt|pptm|ppsx?|potx?|odp|key)$/i, xlsx: /\.(?:xls|xlsm|xlsb|xltx?|ods|csv|tsv|numbers)$/i };

const list = new Intl.ListFormat('en-GB', { type: 'conjunction' });

/** Why a file cannot be translated, or null. */
export function problemWith(file: File, maxBytes: number, formats: FileFormat[]): string | null {
  const related = formats.find(({ id }) => RELATED[id]?.test(file.name));
  if (related) return `This is an older or different format. Save it as ${related.extension} in ${related.program} and try again.`;
  if (!formats.some(({ extension }) => file.name.toLowerCase().endsWith(extension))) return `Only ${list.format(formats.map(({ name, extension }) => `${name}s (${extension})`))} can be translated.`;
  if (file.size === 0) return 'This file is empty.';
  return file.size > maxBytes ? `This file is ${bytes(file.size)}. The limit is ${bytes(maxBytes)}.` : null;
}

/** A file's name without its ending. */
export function shownName(name: string, formats: FileFormat[]): string {
  const format = formats.find(({ extension }) => name.toLowerCase().endsWith(extension));
  return format ? name.slice(0, -format.extension.length) : name;
}

const KINDS: Record<string, string> = { table: 'Table', box: 'Text box', header: 'Header', footer: 'Footer', note: 'Note', comment: 'Comment', picture: 'Picture', chart: 'Chart', properties: 'Properties', design: 'Slide design', sheet: 'Sheet name', cell: '' };
/** What kind of text a paragraph is, where that is worth saying. */
export const kindName = ({ kind, place }: Pick<Paragraph, 'kind' | 'place'>): string | null =>
  [kind === 'note' && place ? 'Speaker notes' : KINDS[kind], place?.cell].filter(Boolean).join(' ') || null;

/** What to say before each paragraph: the slide or sheet that begins with it, or null. */
export function groupsOf(paragraphs: Array<Pick<Paragraph, 'kind' | 'place'>>): Array<string | null> {
  if (!paragraphs.some(({ place }) => place)) return paragraphs.map(() => null);
  const whole = paragraphs.some(({ place }) => place?.sheet !== undefined) ? 'Workbook' : 'Presentation';
  let last: string | null = null;
  return paragraphs.map(({ kind, place }) => {
    const group = kind === 'design' ? 'Slide design' : place?.sheet !== undefined ? `Sheet “${place.sheet}”` : place ? `Slide ${place.page}` : whole;
    if (group === last) return null;
    last = group;
    return group;
  });
}

const CODES: Record<IssueCode, { label: string; tone: Tone }> = {
  'kept-source': { label: 'Not translated', tone: 'kept' },
  untranslated: { label: 'Unchanged', tone: 'check' },
  shortened: { label: 'Much shorter', tone: 'check' },
  lengthened: { label: 'Much longer', tone: 'check' },
  'numbers-changed': { label: 'Number differs', tone: 'check' },
  'box-grown': { label: 'Box made taller', tone: 'neutral' },
  'text-shrunk': { label: 'Text made smaller', tone: 'neutral' },
  'may-overflow': { label: 'May not fit', tone: 'check' },
  'skipped-text': { label: 'Not reached', tone: 'kept' },
  'term-missing': { label: 'Term', tone: 'check' },
};
export const checkCode = (code: IssueCode): { label: string; tone: Tone } => CODES[code] ?? { label: 'To check', tone: 'check' };

export interface Check extends Issue { paragraph: Paragraph | undefined }

/** Issues with the paragraphs they belong to, in reading order; those without one last. */
export function checksOf(issues: Issue[], paragraphs: Paragraph[]): Check[] {
  const byBlock = new Map(paragraphs.map((paragraph) => [paragraph.blockId, paragraph]));
  return issues
    .map((issue) => ({ ...issue, paragraph: byBlock.get(issue.blockId) }))
    .sort((a, b) => (a.paragraph?.position ?? Infinity) - (b.paragraph?.position ?? Infinity) || 0);
}

export const checksLabel = (value: number): string => plural(value, 'place to check', 'places to check');

/** What a person gets back by deleting a document before its time. */
export function whatDeletingFrees(job: Pick<Job, 'size' | 'created_at'>, now: Date = new Date()): string {
  const today = now.getTime() - new Date(job.created_at).getTime() < 86_400_000;
  return `This frees ${bytes(job.size)}${today ? ' and one of your documents for today' : ''}.`;
}
