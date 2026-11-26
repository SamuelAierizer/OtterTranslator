import { promises as fs } from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { translateDocument } from '../engine/index.js';
import { QuotaExhaustedError, TranslationBlockedError } from '../engine/errors.js';
import { formatById, type FormatId } from '../engine/formats/index.js';
import type { TranslationReport } from '../engine/types.js';
import { getDb } from './db.js';
import type { Config } from './config.js';
import { ParagraphLog } from './paragraphs.js';
import { filesOf, jobTerms, type Workspace } from './workspace.js';
import type { Job, QuotaStore } from './types.js';

const FAILURE_TEXT: Record<string, string> = {
  quota_exhausted: 'The translation budget is used up. Try again when it renews, or use your own key.',
};

/** Translates queued documents, a few at a time. The owning server must await stop before closing SQLite. */
export class JobQueue {
  private running = false;
  private loops: Promise<void>[] = [];
  private controllers = new Set<AbortController>();
  private wake = new Set<() => void>();

  constructor(private config: Config, private quotaStore: QuotaStore, private workspace: Workspace) {}

  /** Recover interrupted work, then start the workers. */
  async start(): Promise<void> {
    if (this.running) return;
    await getDb().run(
      `UPDATE jobs SET status='failed', stage='interrupted',
       error_message='The server restarted during translation. Please translate it again.',
       completed_at=? WHERE status='running'`,
      [new Date().toISOString()],
    );
    this.running = true;
    this.loops = Array.from({ length: this.config.concurrency }, () => this.processQueue());
  }

  /** New work: workers look at once instead of at their next turn. */
  notify(): void { for (const wake of this.wake) wake(); }

  /** Stop taking jobs, abort active provider work and await all worker writes. */
  async stop(): Promise<void> {
    this.running = false;
    for (const controller of this.controllers) controller.abort();
    this.notify();
    await Promise.all(this.loops);
  }

  private async processQueue(): Promise<void> {
    while (this.running) {
      try {
        // Claiming is one statement, so that workers never take the same document.
        const job = await getDb().get<Job>(
          `UPDATE jobs SET status='running', stage='validating' WHERE id=(
             SELECT id FROM jobs WHERE status='queued' AND expires_at>? ORDER BY created_at, rowid LIMIT 1) AND status='queued' RETURNING *`,
          [new Date().toISOString()],
        );
        if (job && this.running) {
          await this.processJob(job);
        } else {
          await new Promise<void>((resolve) => {
            const wake = (): void => { clearTimeout(timer); this.wake.delete(wake); resolve(); };
            const timer = setTimeout(wake, 500);
            this.wake.add(wake);
          });
        }
      } catch (error) {
        console.error('Queue processing error', error);
        await new Promise<void>((resolve) => { setTimeout(resolve, 1000); });
      }
    }
  }

  private async processJob(job: Job): Promise<void> {
    const db = getDb();
    const files = filesOf(this.config, job);
    const format = formatById(job.format as FormatId);
    let updates = Promise.resolve();
    let progressError: Error | undefined;
    let retained = 0;
    let report: TranslationReport | undefined;
    const log = new ParagraphLog();
    this.workspace.track(job.id, log);
    const controller = new AbortController();
    this.controllers.add(controller);
    const timeout = setTimeout((): void => controller.abort(), 60 * 60 * 1000);

    try {
      const buffer = await fs.readFile(files.input);
      const output = await translateDocument(buffer, {
        signal: controller.signal,
        from: job.from_lang,
        to: job.to_lang,
        backend: this.config.demo ? 'identity' : 'composite',
        quota: this.quotaStore,
        terms: await jobTerms(job),
        verify: process.env.ENABLE_LLM_REVIEW === 'true',
        onParagraphs: (paragraphs) => { log.publish(paragraphs); log.reading = false; },
        onReport: (made) => { report = made; },
        onStage: (stage: string, progress: number): void => {
          updates = updates.then(async (): Promise<void> => {
            if (progressError) return;
            try {
              await db.run('UPDATE jobs SET stage=?, progress=? WHERE id=?', [stage, progress, job.id]);
            } catch (error) {
              progressError = error instanceof Error ? error : new Error('Failed to save job progress');
              controller.abort();
            }
          });
        },
        onTagMismatch: (): void => { retained++; },
      });
      await updates;
      if (progressError) throw progressError;
      if (controller.signal.aborted) throw new Error('Translation interrupted or timed out. Submit again to retry.');

      const filename = `${job.id}${format.extension}`;
      const outputPath = path.join(this.config.outputDir, filename);
      await fs.writeFile(`${outputPath}.tmp`, output);
      await fs.rename(`${outputPath}.tmp`, outputPath);
      log.reading = false;
      await log.save(files.paragraphs);
      const done: Job = { ...job, output_filename: filename };
      if (report) {
        await this.workspace.keepReport(done, report);
        await db.run('INSERT INTO usage (id,user_id,at,from_lang,to_lang,format,characters_sent,characters_saved,paragraphs) VALUES (?,?,?,?,?,?,?,?,?)',
          [randomUUID(), job.user_id, new Date().toISOString(), job.from_lang, job.to_lang, job.format, report.charactersSent, report.charactersReused, report.paragraphs]);
      }
      await db.run(
        `UPDATE jobs SET status='done', stage='done', progress=100, retained_blocks=?, output_filename=?, completed_at=? WHERE id=?`,
        [retained, filename, new Date().toISOString(), job.id],
      );
    } catch (error) {
      await updates;
      const failure = progressError || error;
      const status = failure instanceof QuotaExhaustedError ? 'quota_exhausted' : failure instanceof TranslationBlockedError ? 'blocked' : 'failed';
      const message = progressError ? progressError.message
        : controller.signal.aborted ? 'Translation interrupted or timed out. Submit again to retry.'
          : FAILURE_TEXT[status] ?? (failure instanceof Error ? failure.message : 'Translation failed');
      await db.run('UPDATE jobs SET status=?, stage=?, error_message=?, completed_at=? WHERE id=?', [status, status, message, new Date().toISOString(), job.id]);
    } finally {
      clearTimeout(timeout);
      this.controllers.delete(controller);
      this.workspace.release(job.id);
    }
  }
}
