/** Cached, owner-protected previews. One conversion runs at a time across the server. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { officeRendering } from '../engine/formats/office.js';
import { jobLock, Lifecycle, artifactDirectory } from './lifecycle.js';
import { randomUUID } from 'node:crypto';
import { getDb } from './db.js';
import type { Config } from './config.js';
import type { Job } from './types.js';
import { filesOf } from './workspace.js';
import type { PreviewRenderer } from './preview-renderer.js';

type Side = 'source' | 'result';
type State = 'none' | 'rendering' | 'ready' | 'failed';
interface Cache { stamp: string; version: number }
interface Task { stamp: string; state: State; expires: number }
export const previewFile = (directory: string, id: string, side: Side) => path.join(directory, `${id}.preview-${side}.pdf`);
const stampOf = async (file: string): Promise<string> => { const stat = await fs.stat(file); return `${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`; };

export class Previews {
  private tasks = new Map<string, Task>();
  private queue: Promise<void> = Promise.resolve();
  private abort = new AbortController();
  private stopped = false;
  constructor(private config: Config, private render: PreviewRenderer | null) {}

  async nativeArtifact(job: Job, side: Side) {
    return getDb().get<{ path: string }>("SELECT path FROM artifacts WHERE job_id=? AND kind=? AND revision=? AND format='pdf' AND state='published'", [job.id, `preview-${side}`, side === 'source' ? 0 : job.published_revision]);
  }
  async file(job: Job, side: Side): Promise<string> {
    const artifact = await this.nativeArtifact(job, side);
    return artifact && job.converter === 'indesign-server' ? path.join(this.config.outputDir, artifact.path) : previewFile(this.config.outputDir, job.id, side);
  }
  async status(job: Job, request = false) {
    if (job.converter === 'indesign-server') {
      const available = async (side: Side) => {
        const artifact = await this.nativeArtifact(job, side);
        if (!artifact) return 'none';
        try { await fs.access(path.join(this.config.outputDir, artifact.path)); return 'ready'; } catch { return 'failed'; }
      };
      return { available: true, source: await available('source'), result: await available('result'), updating: Boolean(job.updating), version: job.published_revision };
    }
    if (!this.render || !officeRendering[(job.working_format || job.format) as keyof typeof officeRendering]) return { available: false, source: 'none', result: 'none', updating: false, version: 0 };
    for (const [key, task] of this.tasks) {
      if (task.state !== 'rendering' && task.expires <= Date.now()) this.tasks.delete(key);
    }
    const files = filesOf(this.config, job);
    let version = 0;
    const side = async (name: Side, input: string | null): Promise<State> => {
      if (!input || (name === 'result' && job.status !== 'done')) return 'none';
      const destination = previewFile(this.config.outputDir, job.id, name);
      let stamp: string;
      try { stamp = `${name === 'result' ? job.published_revision : job.source_revision}:${await stampOf(input)}`; } catch { return 'none'; }
      let cached: Cache | null = null;
      try {
        cached = JSON.parse(await fs.readFile(`${destination}.json`, 'utf8')) as Cache;
        await fs.access(destination);
      } catch { cached = null; }
      if (name === 'result' && cached) version = cached.version;
      const key = `${job.id}:${name}`;
      const task = this.tasks.get(key);
      const fresh = cached?.stamp === stamp;
      if (fresh) return 'ready';
      if (name === 'result' && job.updating) return cached ? 'ready' : 'none';
      if (task?.state === 'rendering') return cached ? 'ready' : 'rendering';
      if (task?.stamp === stamp && task.state === 'failed' && !request) return 'failed';
      // GET refreshes an existing cache after corrections; POST requests the initial rendering.
      if (!this.stopped && (request || cached || task)) {
        if ([...this.tasks.values()].filter((item) => item.state === 'rendering').length >= 50) return 'failed';
        const pending: Task = { stamp, state: 'rendering', expires: Date.parse(job.expires_at) };
        this.tasks.set(key, pending);
        this.queue = this.queue.then(async () => {
          try {
            this.abort.signal.throwIfAborted();
            const current = await getDb().get<Job>('SELECT * FROM jobs WHERE id=? AND expires_at>?', [job.id, new Date().toISOString()]);
            if (!current) { this.tasks.delete(key); return; }
            if (name === 'result' && current.updating) { pending.state = 'none'; return; }
            const lifecycle = new Lifecycle(this.config);
            const operation = await lifecycle.operation(current, `preview-${name}`);
            let pdf: Buffer;
            try {
              pdf = await this.render!(input, path.extname(input), AbortSignal.any([this.abort.signal, operation.context.signal]), path.join(this.config.outputDir, operation.directory));
            } finally {
              operation.release();
              await fs.rm(path.join(this.config.outputDir, operation.directory), { recursive: true, force: true });
              await getDb().run('DELETE FROM operations WHERE id=?', [operation.context.id]);
              await lifecycle.discardIfDeleted(job.id, operation.directory);
            }
            const alive = await getDb().get<Job>('SELECT * FROM jobs WHERE id=? AND expires_at>?', [job.id, new Date().toISOString()]);
            if (!alive) { this.tasks.delete(key); return; }
            if ((name === 'result' && (alive.updating || alive.published_revision !== job.published_revision)) || `${name === 'result' ? alive.published_revision : alive.source_revision}:${await stampOf(input)}` !== stamp) { pending.state = 'none'; return; }
            await jobLock(job.id, async () => {
              const latest = await getDb().get<Job>('SELECT * FROM jobs WHERE id=? AND deleting=0 AND expires_at>?', [job.id, new Date().toISOString()]);
              if (!latest || (name === 'result' && (latest.updating || latest.published_revision !== job.published_revision))) { pending.state = 'none'; return; }
              const next = { stamp, version: Math.max(Date.now(), (cached?.version ?? 0) + 1) };
              const revision = name === 'source' ? 0 : job.published_revision;
              const relative = path.join(artifactDirectory(job.id), `preview-${name}-r${revision}.pdf`);
              await fs.mkdir(path.dirname(path.join(this.config.outputDir, relative)), { recursive: true });
              const immutable = path.join(this.config.outputDir, relative);
              try { await fs.writeFile(immutable, pdf, { flag: 'wx' }); }
              catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; pdf = await fs.readFile(immutable); }
              await fs.writeFile(`${destination}.tmp`, pdf);
              await fs.rename(`${destination}.tmp`, destination);
              await fs.writeFile(`${destination}.json.tmp`, JSON.stringify(next));
              await fs.rename(`${destination}.json.tmp`, `${destination}.json`);
              await getDb().run("INSERT OR IGNORE INTO artifacts (id,job_id,kind,format,mime,revision,path,size,state) VALUES (?,?,?,'pdf','application/pdf',?,?,?,'published')", [randomUUID(), job.id, `preview-${name}`, revision, relative, pdf.length]);
            });
            this.tasks.delete(key);
          } catch { pending.state = 'failed'; }
        });
        return cached ? 'ready' : 'rendering';
      }
      return 'none';
    };
    const source = await side('source', files.input);
    const result = await side('result', files.output);
    const updating = Boolean(job.updating) || this.tasks.get(`${job.id}:result`)?.state === 'rendering';
    return { available: true, source, result, updating, version };
  }

  async idle(): Promise<void> { await this.queue; }
  async close(): Promise<void> { this.stopped = true; this.abort.abort(); await this.queue; this.tasks.clear(); }
}
