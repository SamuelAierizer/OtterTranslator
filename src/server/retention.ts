import { promises as fs } from 'fs';
import path from 'path';
import { getDb } from './db.js';
import type { Job } from './types.js';

const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;
/** Names of the files kept for a document. */
const MANAGED = /^[a-f0-9-]{36}(?:-input)?(?:\.(?:docx|pptx|xlsx|idml|paragraphs\.json|report\.json|preview-(?:source|result)\.pdf(?:\.json)?))?(?:\.tmp)?$/;

async function deleteFile(filename: string): Promise<void> {
  try {
    await fs.unlink(filename);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** Every file kept for a document. */
export const filesKept = (job: Pick<Job, 'id' | 'input_filename' | 'output_filename'>): string[] =>
  [job.input_filename, job.output_filename, `${job.id}.paragraphs.json`, `${job.id}.report.json`, ...['source', 'result'].flatMap((side) => [`${job.id}.preview-${side}.pdf`, `${job.id}.preview-${side}.pdf.json`, `${job.id}.preview-${side}.pdf.tmp`, `${job.id}.preview-${side}.pdf.json.tmp`])].filter((name): name is string => Boolean(name));

/** Removes a document's files and then its row. A filesystem failure keeps the row for a later retry. */
export async function removeJob(directory: string, job: Job): Promise<void> {
  // Make pending conversions ineligible to publish before removing artifacts.
  await getDb().run('UPDATE jobs SET expires_at=MIN(expires_at,?) WHERE id=?', [new Date().toISOString(), job.id]);
  for (const filename of filesKept(job)) await deleteFile(path.join(directory, filename));
  await getDb().run('DELETE FROM jobs WHERE id=?', [job.id]);
}

/**
 * Remove expired documents and old orphan files from the managed directory.
 * A filesystem failure is reported and its job row is kept for a later retry;
 * other jobs continue to be cleaned. Database errors still reject the operation.
 * Returns the number of job rows successfully removed, excluding orphan files.
 */
export async function purgeExpiredOutputs(directory: string, reportError: (error: unknown) => void = console.error): Promise<number> {
  const db = getDb();
  const expired = await db.all<Job>(`SELECT * FROM jobs WHERE status!='running' AND expires_at<=?`, [new Date().toISOString()]);
  let removed = 0;
  for (const job of expired) {
    try {
      await removeJob(directory, job);
      removed++;
    } catch (error) {
      reportError(error);
    }
  }

  const kept = new Set((await db.all<Job>('SELECT * FROM jobs')).flatMap(filesKept));
  for (const file of await fs.readdir(directory)) {
    if (kept.has(file) || !MANAGED.test(file)) continue;
    try {
      const filename = path.join(directory, file);
      if ((await fs.stat(filename)).mtimeMs <= Date.now() - ORPHAN_AGE_MS) await deleteFile(filename);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') reportError(error);
    }
  }
  return removed;
}
