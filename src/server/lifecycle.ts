/** Durable conversion boundary around the synchronous document engine. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { formatById } from '../engine/formats/index.js';
import type { TranslationReport } from '../engine/types.js';
import { getDb } from './db.js';
import type { Config } from './config.js';
import type { Job } from './types.js';
import type { Stored } from './paragraphs.js';

export class LifecycleError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export const sourceMime = (format: string): string => format === 'indd' ? 'application/x-indesign' : formatById(format).mimeType;
const controllers = new Map<string, Set<AbortController>>();
export function watchJob(id: string, controller: AbortController): () => void {
  const set = controllers.get(id) ?? new Set<AbortController>();
  set.add(controller); controllers.set(id, set);
  return () => { set.delete(controller); if (!set.size) controllers.delete(id); };
}
export function cancelJob(id: string): void { for (const controller of controllers.get(id) ?? []) controller.abort(); }
const locks = new Map<string, Promise<unknown>>();
/** All commits, deletion and edit acceptance for a job share this boundary. */
export async function jobLock<T>(id: string, work: () => Promise<T>): Promise<T> {
  const previous = locks.get(id) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(work);
  locks.set(id, next);
  try { return await next; } finally { if (locks.get(id) === next) locks.delete(id); }
}
export interface Artifact {
  id: string; job_id: string; kind: string; format: string; mime: string;
  revision: number; path: string; size: number; state: 'published' | 'staged';
}
export interface OperationContext { id: string; jobId: string; revision: number; signal: AbortSignal; targetLanguage?: string }
export interface ConversionResult { buffer: Buffer; format: string; mime: string; kind?: string; reviewRequired?: boolean }
export interface ImportResult extends ConversionResult { sourceVersion: string | null; converter: string; converterVersion: string; artifacts?: ConversionResult[] }
export interface LifecycleAdapter {
  maintenance?(): Promise<void>;
  inspect(buffer: Buffer, context: OperationContext): Promise<{ sourceVersion: string | null; metadata?: unknown }>;
  normalize(buffer: Buffer, context: OperationContext): Promise<ImportResult>;
  export(buffer: Buffer, workingFormat: string, context: OperationContext): Promise<ConversionResult[]>;
  preflight(outputs: ConversionResult[], context: OperationContext): Promise<{ reviewRequired: boolean }>;
}
export const identityAdapter = (sourceFormat: string): LifecycleAdapter => ({
  async inspect() { return { sourceVersion: null }; },
  async normalize(buffer) {
    return { buffer, format: sourceFormat, mime: formatById(sourceFormat).mimeType, sourceVersion: null, converter: 'identity', converterVersion: '1' };
  },
  async export(buffer, format) { return [{ buffer, format, mime: formatById(format).mimeType }]; },
  async preflight() { return { reviewRequired: sourceFormat === 'idml' }; },
});
export interface TranslationData { paragraphRevision?: number; paragraphs: Stored[]; report?: TranslationReport; remedies: string[]; demo: boolean }
const alive = (job: Job | undefined): job is Job => Boolean(job && !job.deleting && Date.parse(job.expires_at) > Date.now());
export const artifactDirectory = (id: string): string => `${id}.artifacts`;

export class Lifecycle {
  constructor(private config: Config, private adapters: Record<string, LifecycleAdapter> = {}) {}
  adapter(job: Job): LifecycleAdapter { return this.adapters[job.source_format || job.format] ?? identityAdapter(job.source_format || job.format); }
  async current(id: string): Promise<Job> {
    const job = await getDb().get<Job>('SELECT * FROM jobs WHERE id=?', [id]);
    if (!alive(job)) throw new LifecycleError(404, 'This document has been deleted or expired.');
    return job;
  }
  async stage(id: string, stage: string): Promise<void> {
    await getDb().run('UPDATE jobs SET stage=? WHERE id=? AND deleting=0 AND expires_at>?', [stage, id, new Date().toISOString()]);
  }
  async operation(job: Job, kind: 'normalize' | 'checkpoint' | 'export' | 'preview-source' | 'preview-result'): Promise<{ context: OperationContext; directory: string; release: () => void }> {
    return jobLock(job.id, async () => {
      await this.current(job.id);
      const id = `${job.id}:${kind}:${kind === 'normalize' ? 0 : job.revision}`;
      const directory = path.join(artifactDirectory(job.id), randomUUID());
      await fs.mkdir(path.join(this.config.outputDir, directory), { recursive: true });
      await getDb().run('INSERT INTO operations (id,job_id,revision,directory,state) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET directory=excluded.directory,state=excluded.state', [id, job.id, job.revision, directory, 'active']);
      const controller = new AbortController();
      return { context: { id, jobId: job.id, revision: kind === 'normalize' ? 0 : job.revision, signal: controller.signal, targetLanguage: job.to_lang }, directory, release: watchJob(job.id, controller) };
    });
  }
  async import(job: Job, signal: AbortSignal): Promise<Buffer> {
    const existing = await getDb().get<Artifact>("SELECT * FROM artifacts WHERE job_id=? AND kind='working-source'", [job.id]);
    if (existing) return fs.readFile(path.join(this.config.outputDir, existing.path));
    const op = await this.operation(job, 'normalize');
    op.context.signal = AbortSignal.any([signal, op.context.signal]);
    try {
      const buffer = await fs.readFile(path.join(this.config.outputDir, job.input_filename));
      await this.stage(job.id, 'inspect');
      const inspected = await this.adapter(job).inspect(buffer, op.context);
      await this.stage(job.id, 'normalize');
      const normalized = await this.adapter(job).normalize(buffer, op.context);
      // Validation remains synchronous and belongs to the engine, after import.
      formatById(normalized.format).open(normalized.buffer);
      const extra = [...(normalized.artifacts ?? []), ...(inspected.metadata ? [{ buffer: Buffer.from(JSON.stringify(inspected.metadata)), format: 'json', mime: 'application/json', kind: 'native-inspection' }] : [])];
      const imported = await this.prepare(job, op.directory, extra, 0);
      const filename = path.join(op.directory, `working${formatById(normalized.format).extension}`);
      await fs.writeFile(path.join(this.config.outputDir, filename), normalized.buffer);
      await jobLock(job.id, async () => {
        await this.current(job.id);
        getDb().atomic([
          { sql: 'UPDATE jobs SET source_format=?,source_version=?,working_format=?,converter=?,converter_version=?,source_revision=? WHERE id=?', params: [job.source_format || job.format, inspected.sourceVersion ?? normalized.sourceVersion, normalized.format, normalized.converter, normalized.converterVersion, createHash('sha256').update(buffer).digest('hex'), job.id] },
          { sql: "INSERT OR IGNORE INTO artifacts (id,job_id,kind,format,mime,revision,path,size,state) VALUES (?,?, 'source',?,?,0,?,?,'published')", params: [randomUUID(), job.id, job.source_format || job.format, sourceMime(job.source_format || job.format), job.input_filename, buffer.length] },
          ...imported,
          this.insert(job.id, 'working-source', normalized.format, normalized.mime, 0, filename, normalized.buffer.length),
          { sql: "UPDATE operations SET state='complete' WHERE id=?", params: [op.context.id] },
        ]);
      });
      return normalized.buffer;
    } finally { op.release(); await this.discardIfDeleted(job.id, op.directory); }
  }
  private async prepare(job: Job, directory: string, outputs: ConversionResult[], revision: number) {
    const rows = [];
    const kinds = new Set(['source', 'working-source', 'translated-working', 'paragraphs', 'report', 'primary']);
    for (const [i, output] of outputs.entries()) {
      const kind = output.kind ?? `import-${i}`;
      if (!/^[a-z][a-z0-9-]{0,60}$/.test(kind) || kinds.has(kind) || !/^[a-z0-9]+$/.test(output.format)) throw new Error('Invalid auxiliary artifact');
      kinds.add(kind);
      const filename = path.join(directory, `import-${i}.${output.format}`);
      await fs.writeFile(path.join(this.config.outputDir, filename), output.buffer);
      rows.push(this.insert(job.id, kind, output.format, output.mime, revision, filename, output.buffer.length));
    }
    return rows;
  }
  private insert(id: string, kind: string, format: string, mime: string, revision: number, filename: string, size: number) {
    return { sql: 'INSERT OR REPLACE INTO artifacts (id,job_id,kind,format,mime,revision,path,size,state) VALUES (?,?,?,?,?,?,?,?,?)', params: [randomUUID(), id, kind, format, mime, revision, filename, size, 'published'] };
  }
  /** Persist the paid result before attempting any fallible export. */
  async checkpoint(job: Job, output: Buffer, data: TranslationData, paid = true): Promise<Job> {
    const op = await this.operation(job, 'checkpoint');
    try {
      const filename = path.join(op.directory, `translated${formatById(job.working_format || job.format).extension}`);
      await fs.writeFile(path.join(this.config.outputDir, filename), output);
      return await jobLock(job.id, async () => {
        const current = await this.current(job.id);
        if (current.revision !== job.revision) throw new LifecycleError(409, 'A newer revision exists. Reload the document.');
        getDb().atomic([
          { sql: "UPDATE jobs SET checkpoint=?,translation_data=?,translation_revision=translation_revision+?,stage='export' WHERE id=?", params: [filename, JSON.stringify(data), paid ? 1 : 0, job.id] },
          { sql: "UPDATE operations SET state='checkpoint' WHERE id=?", params: [op.context.id] },
          ...(paid && data.report ? [{ sql: 'INSERT OR IGNORE INTO usage (id,user_id,at,from_lang,to_lang,format,characters_sent,characters_saved,paragraphs) VALUES (?,?,?,?,?,?,?,?,?)', params: [op.context.id, job.user_id, new Date().toISOString(), job.from_lang, job.to_lang, job.format, data.report.charactersSent, data.report.charactersReused, data.report.paragraphs] }] : []),
        ]);
        return this.current(job.id);
      });
    } finally { op.release(); await this.discardIfDeleted(job.id, op.directory); }
  }
  /** The only visibility switch is the final database transaction. Files are immutable. */
  async publish(job: Job, signal = new AbortController().signal): Promise<void> {
    if (job.output_filename && job.published_revision === job.revision && job.stage !== 'export_failed') return;
    if (!job.checkpoint || !job.translation_data) throw new Error('No translated checkpoint');
    const op = await this.operation(job, 'export');
    op.context.signal = AbortSignal.any([signal, op.context.signal]);
    try {
      await this.stage(job.id, 'export');
      const outputs = await this.adapter(job).export(await fs.readFile(path.join(this.config.outputDir, job.checkpoint)), job.working_format, op.context);
      if (!outputs.length) throw new Error('Export produced no output');
      const kinds = new Set(['translated-working', 'paragraphs', 'report']);
      const prepared: Array<{ output: ConversionResult; filename: string }> = [];
      for (const [i, output] of outputs.entries()) {
        const kind = i === 0 ? 'primary' : output.kind ?? `export-${i}`;
        if (!/^[a-z][a-z0-9-]{0,60}$/.test(kind) || kinds.has(kind)) throw new Error('Invalid export kind');
        kinds.add(kind);
        if (!/^[a-z0-9]+$/i.test(output.format)) throw new Error('Invalid export format');
        const filename = path.join(op.directory, `output-${i}.${output.format}`);
        await fs.writeFile(path.join(this.config.outputDir, filename), output.buffer);
        prepared.push({ output, filename });
      }
      await this.stage(job.id, 'preflight');
      const preflight = await this.adapter(job).preflight(outputs, op.context);
      const data = JSON.parse(job.translation_data) as TranslationData;
      const reportFile = path.join(op.directory, 'report.json');
      await fs.writeFile(path.join(this.config.outputDir, reportFile), JSON.stringify(data.report ?? { issues: [] }));
      const paragraphsFile = path.join(op.directory, 'paragraphs.json');
      await fs.writeFile(path.join(this.config.outputDir, paragraphsFile), JSON.stringify(data.paragraphs));
      op.context.signal.throwIfAborted();
      await jobLock(job.id, async () => {
        const current = await this.current(job.id);
        if (current.revision !== job.revision || current.checkpoint !== job.checkpoint) throw new LifecycleError(409, 'A newer revision exists. Reload the document.');
        const issues = data.report?.issues.filter(issue => !issue.applied).length ?? 0;
        const state = issues || preflight.reviewRequired ? 'review_required' : 'ready';
        const published = getDb().atomic([
          ...prepared.map(({ output, filename }, i) => this.insert(job.id, i === 0 ? 'primary' : output.kind ?? `export-${i}`, output.format, output.mime, job.revision, filename, output.buffer.length)),
          this.insert(job.id, 'translated-working', job.working_format, formatById(job.working_format).mimeType, job.revision, job.checkpoint!, (await fs.stat(path.join(this.config.outputDir, job.checkpoint!))).size),
          this.insert(job.id, 'paragraphs', 'json', 'application/json', job.revision, paragraphsFile, Buffer.byteLength(JSON.stringify(data.paragraphs))),
          this.insert(job.id, 'report', 'json', 'application/json', job.revision, reportFile, Buffer.byteLength(JSON.stringify(data.report ?? { issues: [] }))),
          { sql: "UPDATE jobs SET output_filename=?,published_revision=?,status='done',stage=?,review_state=?,preflight_required=?,progress=100,updating=0,issues=?,error_message=NULL,completed_at=? WHERE id=?", params: [prepared[0].filename, job.revision, state, state, Number(preflight.reviewRequired), issues, new Date().toISOString(), job.id] },
          { sql: "UPDATE operations SET state='complete' WHERE id=?", params: [op.context.id] },
        ], { sql: 'SELECT id FROM jobs WHERE id=? AND revision=? AND checkpoint=? AND deleting=0 AND expires_at>?', params: [job.id, job.revision, job.checkpoint, new Date().toISOString()] });
        if (!published) throw new LifecycleError(409, 'Publication was superseded or the document expired.');
      });
    } catch (error) {
      await getDb().run("UPDATE operations SET state='failed' WHERE id=?", [op.context.id]);
      throw error;
    } finally { op.release(); await this.discardIfDeleted(job.id, op.directory); }
  }
  async discardIfDeleted(id: string, directory: string): Promise<void> {
    const job = await getDb().get<Job>('SELECT * FROM jobs WHERE id=?', [id]);
    if (!alive(job)) {
      await fs.rm(path.join(this.config.outputDir, directory), { recursive: true, force: true });
      await fs.rmdir(path.join(this.config.outputDir, artifactDirectory(id))).catch((error: NodeJS.ErrnoException) => { if (!['ENOENT', 'ENOTEMPTY'].includes(error.code ?? '')) throw error; });
    }
  }
  async artifacts(job: Job): Promise<Artifact[]> {
    return getDb().all<Artifact>("SELECT * FROM artifacts WHERE job_id=? AND state='published' ORDER BY revision,kind", [job.id]);
  }
  async maintenance(): Promise<void> {
    for (const adapter of new Set(Object.values(this.adapters))) await adapter.maintenance?.();
  }
  /** Reconcile historical metadata without modifying document files. */
  async reconcile(): Promise<void> {
    const db = getDb();
    // Legacy auxiliary files are registered in place, never synthesized or rewritten.
    for (const job of await db.all<Job>('SELECT * FROM jobs')) {
      for (const [kind, suffix, format, mime] of [
        ['paragraphs', '.paragraphs.json', 'json', 'application/json'], ['report', '.report.json', 'json', 'application/json'],
        ['preview-source', '.preview-source.pdf', 'pdf', 'application/pdf'], ['preview-result', '.preview-result.pdf', 'pdf', 'application/pdf'],
      ]) {
        if (job.published_revision !== 0) continue;
        const filename = `${job.id}${suffix}`;
        try {
          const size = (await fs.stat(path.join(this.config.outputDir, filename))).size;
          await db.run("INSERT OR IGNORE INTO artifacts (id,job_id,kind,format,mime,revision,path,size,state) VALUES (?,?,?,?,?,0,?,?,'published')", [randomUUID(), job.id, kind, format, mime, filename, size]);
        } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      }
    }
    const referenced = new Set((await db.all<Artifact>('SELECT * FROM artifacts')).map(item => item.path));
    for (const job of await db.all<Job>('SELECT * FROM jobs')) if (job.checkpoint) referenced.add(job.checkpoint);
    for (const operation of await db.all<{ id: string; directory: string }>('SELECT * FROM operations')) {
      if (![...referenced].some(filename => filename.startsWith(operation.directory + path.sep))) {
        await fs.rm(path.join(this.config.outputDir, operation.directory), { recursive: true, force: true });
        await db.run('DELETE FROM operations WHERE id=?', [operation.id]);
      } else await db.run("UPDATE operations SET state='complete' WHERE id=?", [operation.id]);
    }
    for (const artifact of await db.all<Artifact>('SELECT * FROM artifacts')) {
      try {
        const filename = path.join(this.config.outputDir, artifact.path);
        const size = (await fs.stat(filename)).size;
        let mime = artifact.mime;
        try { mime = formatById(artifact.format).mimeType; } catch { /* Non-engine artifact. */ }
        await getDb().run('UPDATE artifacts SET size=?,mime=? WHERE id=?', [size, mime, artifact.id]);
        if (artifact.kind === 'source') await getDb().run('UPDATE jobs SET source_revision=COALESCE(source_revision,?) WHERE id=?', [createHash('sha256').update(await fs.readFile(filename)).digest('hex'), artifact.job_id]);
      } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
  }
}
