import { translateDocument } from '../engine/index.js';
import { QuotaExhaustedError, TranslationBlockedError } from '../engine/errors.js';
import type { TranslationReport } from '../engine/types.js';
import { accountBackend, companyAccess } from './credentials.js';
import type { User } from './types.js';
import { watchJob } from './lifecycle.js';
import { getDb } from './db.js';
import type { Config } from './config.js';
import { ParagraphLog } from './paragraphs.js';
import { jobTerms, type Workspace } from './workspace.js';
import { rememberedFor } from './knowledge.js';
import type { Job, QuotaStore } from './types.js';

const FAILURE_TEXT: Record<string, string> = {
  quota_exhausted: 'The translation budget is used up. Try again when it renews.',
};

/** Translates queued documents, a few at a time. The owning server must await stop before closing SQLite. */
export class JobQueue {
  private running = false;
  private loops: Promise<void>[] = [];
  private controllers = new Set<AbortController>();
  private wake = new Set<() => void>();

  constructor(private config: Config, private quotaStore: QuotaStore, private workspace: Workspace, private translate = translateDocument) {}

  /** Recover interrupted work, then start the workers. */
  async start(): Promise<void> {
    if (this.running) return;
    await getDb().run(
      `UPDATE jobs SET status=CASE WHEN checkpoint IS NOT NULL THEN 'queued' ELSE 'failed' END,
       stage=CASE WHEN checkpoint IS NOT NULL THEN 'export' ELSE 'interrupted' END,
       error_message=CASE WHEN checkpoint IS NOT NULL THEN NULL ELSE 'The server restarted during translation. Please translate it again.' END,
       completed_at=? WHERE status='running'`,
      [new Date().toISOString()],
    );
    await this.workspace.lifecycle.reconcile();
    // Accepted corrections are durable even if shutdown happened before rebuild/export.
    for (const job of await getDb().all<Job>("SELECT * FROM jobs WHERE status='done' AND updating=1 AND deleting=0")) this.workspace.rebuild(job.id);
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
          `UPDATE jobs SET status='running', stage='validate', revision=CASE WHEN checkpoint IS NULL THEN revision+1 ELSE revision END WHERE id=(
             SELECT id FROM jobs WHERE status='queued' AND deleting=0 AND expires_at>? ORDER BY created_at, rowid LIMIT 1) AND status='queued' RETURNING *`,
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
    let updates = Promise.resolve();
    let progressError: Error | undefined;
    let retained = 0;
    let report: TranslationReport | undefined;
    const log = new ParagraphLog();
    if (!job.checkpoint) this.workspace.track(job.id, log);
    const controller = new AbortController();
    this.controllers.add(controller);
    const unwatch = watchJob(job.id, controller);
    const timeout = setTimeout((): void => controller.abort(), 60 * 60 * 1000);

    try {
      if (job.checkpoint) {
        await this.workspace.lifecycle.publish(job, controller.signal);
        return;
      }
      const buffer = await this.workspace.lifecycle.import(job, controller.signal);
      job = await this.workspace.lifecycle.current(job.id);
      const user = await db.get<User>('SELECT * FROM users WHERE id=?', [job.user_id]);
      if (!user) throw new Error('Account not found.');
      const backendImpl = await accountBackend(this.config, user, this.quotaStore);
      const output = await this.translate(buffer, {
        signal: controller.signal,
        from: job.from_lang,
        to: job.to_lang,
        backendImpl,
        quota: this.quotaStore,
        terms: await jobTerms(job),
        sentences: rememberedFor(job.user_id, { from: job.from_lang, to: job.to_lang }),
        verify: !this.config.demo && await companyAccess(user) && process.env.ENABLE_LLM_REVIEW === 'true',
        onParagraphs: (paragraphs) => { log.publish(paragraphs); log.reading = false; },
        onReport: (made) => { report = made; },
        onStage: (stage: string, progress: number): void => {
          updates = updates.then(async (): Promise<void> => {
            if (progressError) return;
            try {
              await db.run('UPDATE jobs SET stage=?, progress=? WHERE id=? AND deleting=0 AND expires_at>?', [({ validating: 'validate', translating: 'translate', reconstructing: 'rebuild', writing: 'rebuild' } as Record<string, string>)[stage] ?? stage, progress, job.id, new Date().toISOString()]);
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

      log.reading = false;
      job = await this.workspace.lifecycle.checkpoint(job, output, { paragraphs: log.all(), paragraphRevision: log.rev, report, remedies: [], demo: this.config.demo });
      await this.workspace.lifecycle.publish(job, controller.signal);
      await db.run('UPDATE jobs SET retained_blocks=? WHERE id=?', [retained, job.id]);
    } catch (error) {
      await updates;
      const failure = progressError || error;
      const status = failure instanceof QuotaExhaustedError ? 'quota_exhausted' : failure instanceof TranslationBlockedError ? 'blocked' : 'failed';
      const message = progressError ? progressError.message
        : controller.signal.aborted ? 'Translation interrupted or timed out. Submit again to retry.'
          : FAILURE_TEXT[status] ?? 'Translation failed. Check your provider key and usage allowance in Account.';
      await db.run("UPDATE jobs SET status=?, stage=CASE WHEN checkpoint IS NOT NULL THEN 'export_failed' ELSE ? END, error_message=?, completed_at=? WHERE id=? AND deleting=0", [status, status, job.checkpoint ? 'Export failed. Retry export without another translation charge.' : message, new Date().toISOString(), job.id]);
    } finally {
      unwatch();
      clearTimeout(timeout);
      this.controllers.delete(controller);
      this.workspace.release(job.id);
    }
  }
}
