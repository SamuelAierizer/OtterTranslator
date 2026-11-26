/** What can be done with a finished document: read its paragraphs and checks, correct it, and write the corrections back into the file. */
import { promises as fs } from 'fs';
import path from 'path';
import { rebuildDocument } from '../engine/index.js';
import { checkEdit } from '../engine/judge.js';
import type { Issue, TranslationReport } from '../engine/types.js';
import { anchorName } from '../engine/formats/anchors.js';
import { getDb } from './db.js';
import { termsFor, termsIn } from './knowledge.js';
import type { Config } from './config.js';
import { ParagraphLog, plainOf, publicOf, type PublicParagraph, type Stored } from './paragraphs.js';
import type { Job } from './types.js';

export class WorkspaceError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'WorkspaceError';
  }
}

/** An issue as the web app shows it: with a key that stays the same as long as the place and the problem do. */
export interface CheckedIssue extends Issue {
  key: string;
  checked: boolean;
}

export const issueKey = (issue: Pick<Issue, 'code' | 'blockId' | 'target'>): string => `${issue.code}:${issue.blockId}:${issue.target ?? ''}`;

const parse = <T>(text: string | null | undefined, fallback: T): T => {
  try { return text ? JSON.parse(text) as T : fallback; } catch { return fallback; }
};

/** The words that apply to a document. */
export const jobTerms = (job: Pick<Job, 'user_id' | 'from_lang' | 'to_lang' | 'glossaries'>) =>
  termsFor(job.user_id, job.from_lang, job.to_lang, job.glossaries ? parse<string[]>(job.glossaries, []) : null);

export const filesOf = (config: Config, job: Pick<Job, 'id' | 'input_filename' | 'output_filename'>) => ({
  input: path.join(config.outputDir, job.input_filename),
  output: job.output_filename ? path.join(config.outputDir, job.output_filename) : null,
  paragraphs: path.join(config.outputDir, `${job.id}.paragraphs.json`),
  report: path.join(config.outputDir, `${job.id}.report.json`),
});

export class Workspace {
  /** Logs of documents being worked on; the others are read from their files. */
  private live = new Map<string, ParagraphLog>();
  /** Documents that are being rebuilt, and whether they need another round. */
  private rebuilding = new Map<string, { again: boolean }>();

  constructor(private config: Config) {}

  /** The log of a document being translated is kept in memory until it is done. */
  track(id: string, log: ParagraphLog): void { this.live.set(id, log); }
  release(id: string): void { this.live.delete(id); }

  async log(job: Job): Promise<ParagraphLog | null> {
    return this.live.get(job.id) ?? ParagraphLog.load(filesOf(this.config, job).paragraphs);
  }

  anchor = (job: Job) => (job.format === 'docx' && this.config.preview ? anchorName : () => null);

  async report(job: Job): Promise<{ issues: CheckedIssue[] } | null> {
    try {
      const report = JSON.parse(await fs.readFile(filesOf(this.config, job).report, 'utf8')) as TranslationReport;
      const checked = new Set(parse<string[]>(job.checked, []));
      return { issues: report.issues.map((issue) => ({ ...issue, key: issueKey(issue), checked: checked.has(issueKey(issue)) })) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  /** Remembers the report of a translation and how much of it is still to be looked at. */
  async keepReport(job: Job, report: TranslationReport): Promise<void> {
    const files = filesOf(this.config, job);
    await fs.writeFile(files.report, JSON.stringify(report));
    const checked = new Set(parse<string[]>(job.checked, []));
    const open = report.issues.filter((issue) => !checked.has(issueKey(issue)) && !issue.applied).length;
    await getDb().run('UPDATE jobs SET issues=? WHERE id=?', [open, job.id]);
  }

  async setChecked(job: Job, key: string, checked: boolean): Promise<void> {
    const set = new Set(parse<string[]>(job.checked, []));
    if (checked) set.add(key); else set.delete(key);
    await getDb().run('UPDATE jobs SET checked=? WHERE id=?', [JSON.stringify([...set]), job.id]);
    const report = await this.report({ ...job, checked: JSON.stringify([...set]) });
    if (report) await getDb().run('UPDATE jobs SET issues=? WHERE id=?', [report.issues.filter((issue) => !issue.checked && !issue.applied).length, job.id]);
  }

  /** Chooses, for places, whether the offered remedy is taken; the file is written again. */
  async setRemedies(job: Job, targets: string[], apply: boolean): Promise<void> {
    const set = new Set(parse<string[]>(job.remedies, []));
    for (const target of targets) { if (apply) set.add(target); else set.delete(target); }
    await getDb().run('UPDATE jobs SET remedies=? WHERE id=?', [JSON.stringify([...set]), job.id]);
    this.rebuild(job.id);
  }

  async opened(job: Job, position: number): Promise<Record<string, unknown>> {
    const log = await this.log(job);
    const item = log?.get(position);
    if (!log || !item) throw new WorkspaceError(404, 'This paragraph does not exist.');
    const same = log.all().filter((other) => other.position !== position && other.segments.length === item.segments.length && other.segments.every((segment, i) => segment.source === item.segments[i].source)).length;
    return {
      ...publicOf(item, this.anchor(job)(item.blockId)), corrected: item.state === 'edited', same, terms: await termsIn(job.user_id, job.from_lang, job.to_lang, job.glossaries ? parse<string[]>(job.glossaries, []) : null, item.source),
      segments: item.segments.map((segment, i) => ({ source: segment.source, target: segment.target, machine: item.machine?.[i] ?? segment.target })),
      marks: item.marks,
    };
  }

  /** Records a correction. The pieces are checked first; nothing is changed when one is not acceptable. */
  async correct(job: Job, position: number, texts: Array<string | null>, everywhere: boolean): Promise<{ changed: number; paragraph: PublicParagraph }> {
    const log = await this.writable(job);
    const item = log.get(position);
    if (!item || item.segments.length === 0) throw new WorkspaceError(404, item ? 'This paragraph can be read but not corrected.' : 'This paragraph does not exist.');
    if (!Array.isArray(texts) || texts.length !== item.segments.length || texts.some((text) => text !== null && typeof text !== 'string')) throw new WorkspaceError(400, 'The text does not fit this paragraph.');
    const checked = texts.map((text, i) => (text === null ? { ok: true as const, text: null } : checkEdit(item.segments[i].source, text)));
    const failed = checked.find((result) => !result.ok);
    if (failed && !failed.ok) throw new WorkspaceError(422, failed.problem);
    const final = checked.map((result) => (result.ok ? result.text : null));
    const targets = [item, ...(everywhere ? log.all().filter((other) => other.position !== position && other.segments.length === item.segments.length && other.segments.every((segment, i) => segment.source === item.segments[i].source)) : [])];
    const updates = targets.map((target): Stored => {
      const segments = target.segments.map((segment, i) => ({ source: segment.source, target: final[i] }));
      return { ...target, machine: target.machine ?? target.segments.map(({ target: machine }) => machine), segments, state: 'edited', target: segments.every(({ target: text }) => text !== null) ? plainOf(segments.map(({ target: text }) => text).join(' ')) : target.target };
    });
    log.publish(updates);
    await this.keep(job, log);
    this.rebuild(job.id);
    return { changed: updates.length, paragraph: publicOf(log.get(position)!, this.anchor(job)(item.blockId)) };
  }

  /** Takes a correction back: the machine translation returns. */
  async undo(job: Job, position: number): Promise<{ changed: number; paragraph: PublicParagraph }> {
    const log = await this.writable(job);
    const item = log.get(position);
    if (!item?.machine || item.state !== 'edited') throw new WorkspaceError(404, 'This paragraph has not been corrected.');
    const segments = item.segments.map((segment, i) => ({ source: segment.source, target: item.machine![i] }));
    log.publish([{ ...item, segments, machine: undefined, state: segments.every(({ target }) => target !== null) ? 'done' : 'kept', target: segments.every(({ target }) => target !== null) ? plainOf(segments.map(({ target }) => target).join(' ')) : item.source }]);
    await this.keep(job, log);
    this.rebuild(job.id);
    return { changed: 1, paragraph: publicOf(log.get(position)!, this.anchor(job)(item.blockId)) };
  }

  private async writable(job: Job): Promise<ParagraphLog> {
    if (job.status !== 'done') throw new WorkspaceError(409, 'The document is not ready to be corrected.');
    const log = await this.log(job);
    if (!log) throw new WorkspaceError(409, 'This document was translated before paragraphs were kept. Translate it again to correct it.');
    this.live.set(job.id, log);
    return log;
  }

  private async keep(job: Job, log: ParagraphLog): Promise<void> {
    await log.save(filesOf(this.config, job).paragraphs);
    const corrections = log.all().filter((item) => item.state === 'edited').length;
    await getDb().run('UPDATE jobs SET corrections=?, updating=1 WHERE id=?', [corrections, job.id]);
  }

  /** Writes corrections and chosen remedies into the file, one round at a time per document. */
  rebuild(id: string): void {
    const running = this.rebuilding.get(id);
    if (running) { running.again = true; return; }
    const state = { again: false };
    this.rebuilding.set(id, state);
    void (async () => {
      try {
        do {
          state.again = false;
          const job = await getDb().get<Job>('SELECT * FROM jobs WHERE id=?', [id]);
          if (!job || job.status !== 'done') break;
          await this.writeOnce(job);
        } while (state.again);
      } catch (error) {
        console.error('Rebuilding a document failed', error);
      } finally {
        this.rebuilding.delete(id);
        this.live.delete(id);
        await getDb().run('UPDATE jobs SET updating=0 WHERE id=?', [id]).catch((): void => {});
      }
    })();
  }

  /** Waits until corrections of a document are written. For tests and for shutdown. */
  async idle(): Promise<void> {
    while (this.rebuilding.size) await new Promise((resolve) => setTimeout(resolve, 20));
  }

  private async writeOnce(job: Job): Promise<void> {
    const files = filesOf(this.config, job);
    const log = await this.log(job);
    if (!log || !files.output) return;
    let report: TranslationReport | undefined;
    const output = await rebuildDocument(await fs.readFile(files.input), {
      from: job.from_lang, to: job.to_lang, paragraphs: log.all(), demo: this.config.demo, terms: await jobTerms(job),
      remedies: parse<string[]>(job.remedies, []),
      onReport: (made) => { report = made; },
      onParagraphs: (updates) => log.publish(updates),
    });
    await fs.writeFile(`${files.output}.tmp`, output);
    await fs.rename(`${files.output}.tmp`, files.output);
    await log.save(files.paragraphs);
    if (report) await this.keepReport(job, report);
  }
}
