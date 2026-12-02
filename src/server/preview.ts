/** Cached, owner-protected previews. One conversion runs at a time across the server. */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { formatById } from '../engine/formats/index.js';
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

  async status(job: Job, request = false) {
    if (!this.render || !formatById(job.format).pdfFilter) return { available: false, source: 'none', result: 'none', updating: false, version: 0 };
    for (const [key, task] of this.tasks) {
      if (task.state !== 'rendering' && task.expires <= Date.now()) this.tasks.delete(key);
    }
    const files = filesOf(this.config, job);
    let version = 0;
    const side = async (name: Side, input: string | null): Promise<State> => {
      if (!input || (name === 'result' && job.status !== 'done')) return 'none';
      const destination = previewFile(this.config.outputDir, job.id, name);
      let stamp: string;
      try { stamp = await stampOf(input); } catch { return 'none'; }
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
            const pdf = await this.render!(input, path.extname(input), this.abort.signal);
            const alive = await getDb().get<Job>('SELECT * FROM jobs WHERE id=? AND expires_at>?', [job.id, new Date().toISOString()]);
            if (!alive) { this.tasks.delete(key); return; }
            if ((name === 'result' && alive.updating) || await stampOf(input) !== stamp) { pending.state = 'none'; return; }
            const next = { stamp, version: Math.max(Date.now(), (cached?.version ?? 0) + 1) };
            await fs.writeFile(`${destination}.tmp`, pdf);
            await fs.rename(`${destination}.tmp`, destination);
            await fs.writeFile(`${destination}.json.tmp`, JSON.stringify(next));
            await fs.rename(`${destination}.json.tmp`, `${destination}.json`);
            // Deletion can race the publication of a converted file.
            if (!await getDb().get('SELECT id FROM jobs WHERE id=? AND expires_at>?', [job.id, new Date().toISOString()])) {
              await Promise.all([destination, `${destination}.json`].map((file) => fs.rm(file, { force: true })));
            }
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
