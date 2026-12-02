/** Offline-testable integration boundary; deliberately not enabled by application configuration. */
import { setTimeout as delay } from 'node:timers/promises';
import { getDb } from '../db.js';
import { jobLock, type LifecycleAdapter, type OperationContext, type ConversionResult } from '../lifecycle.js';
import { NativeClient, digest, type NativeOperation, type NativeRequest, type NativeResult } from './client.js';

export class NativeAdapter implements LifecycleAdapter {
  constructor(private client: NativeClient, private sourceFormat: 'idml' | 'indd', private deadlineMs = 300000) {}
  async maintenance(): Promise<void> { await cleanupNative(this.client); }
  private async run(operation: NativeOperation, buffer: Buffer, format: string, context: OperationContext): Promise<{ request: NativeRequest; result: NativeResult }> {
    const operationId = digest(Buffer.from(`${context.id}:${operation}`));
    const fingerprint = digest(Buffer.from(JSON.stringify([operation, digest(buffer), format, context.targetLanguage])));
    // Record intent before any transfer. Deletion uses this independent journal after job rows vanish.
    const expiresAt = await jobLock(context.jobId, async () => {
      const job = await getDb().get<{ expires_at: string }>('SELECT expires_at FROM jobs WHERE id=? AND deleting=0 AND expires_at>?', [context.jobId, new Date().toISOString()]);
      if (!job) throw new Error('Document unavailable');
      const old = await getDb().get<{ fingerprint: string; state: string; service_id: string }>('SELECT fingerprint,state,service_id FROM native_operations WHERE id=?', [operationId]);
      if (old && (old.fingerprint !== fingerprint || old.service_id !== this.client.serviceId || old.state === 'cleanup')) throw new Error('Native operation identity conflict');
      await getDb().run("INSERT OR IGNORE INTO native_operations (id,job_id,revision,fingerprint,service_id,state) VALUES (?,?,?,?,?,'pending')", [operationId, context.jobId, context.revision, fingerprint, this.client.serviceId]);
      return job.expires_at;
    });
    const started = Date.now();
    const timeout = AbortSignal.timeout(operation === 'inspect' ? Math.min(this.deadlineMs, 120000) : this.deadlineMs);
    const signal = AbortSignal.any([context.signal, timeout]);
    let cancellation: Promise<void> | undefined;
    const cancel = async () => {
      await getDb().run('UPDATE native_operations SET cancel_requested=1 WHERE id=?', [operationId]);
      try {
        await this.client.cancel(operationId, AbortSignal.timeout(15000));
        await getDb().run('UPDATE native_operations SET cancel_requested=0 WHERE id=?', [operationId]);
      } catch { /* Maintenance retries durable cancellation intent. */ }
    };
    const onAbort = () => { cancellation = cancel(); };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      signal.throwIfAborted();
      await this.client.health(signal);
      const row = await getDb().get<{ request: string | null }>('SELECT request FROM native_operations WHERE id=?', [operationId]);
      let request: NativeRequest;
      if (row?.request) request = JSON.parse(row.request) as NativeRequest;
      else {
        const input = await this.client.upload(context.jobId, buffer, format, signal);
        request = { protocol: 1, operationId, operation, jobId: context.jobId, revision: context.revision, cancellationId: operationId, targetLanguage: context.targetLanguage || 'und', expiresAt, inputs: [input] };
        await getDb().run('UPDATE native_operations SET request=? WHERE id=?', [JSON.stringify(request), operationId]);
      }
      // POST is idempotent and returns the persisted operation, even after response loss/restart.
      let result = await this.client.submit(request, signal);
      while (result.state === 'running' || result.state === 'queued') {
        await delay(250, undefined, { signal });
        result = await this.client.status(request, signal);
      }
      if (result.state !== 'complete') throw new Error(`Native operation ${result.state}`);
      await getDb().run("UPDATE native_operations SET state='complete',engine_version=?,engine_build=?,duration_ms=?,finding_count=?,failure_code=NULL WHERE id=? AND state!='cleanup'", [result.engineVersion, result.engineBuild, result.durationMs, result.findings.length, operationId]);
      return { request, result };
    } catch (error) {
      await getDb().run("UPDATE native_operations SET state=CASE WHEN state='cleanup' THEN state ELSE 'retryable' END,duration_ms=?,failure_code=? WHERE id=?", [Date.now() - started, signal.aborted ? 'cancelled_or_timed_out' : 'transport_or_contract', operationId]);
      if (signal.aborted) await (cancellation ?? cancel());
      throw error;
    } finally { signal.removeEventListener('abort', onAbort); }
  }
  private async outputs(request: NativeRequest, result: NativeResult, context: OperationContext): Promise<ConversionResult[]> {
    const signal = AbortSignal.any([context.signal, AbortSignal.timeout(this.deadlineMs)]);
    const outputs: ConversionResult[] = [];
    try {
      for (const a of result.artifacts) outputs.push({ buffer: await this.client.download(request, a, signal), format: a.format, mime: a.mime, kind: a.kind });
    } catch (error) {
      await getDb().run('UPDATE native_operations SET cancel_requested=1 WHERE id=?', [request.operationId]);
      try {
        await this.client.cancel(request.cancellationId, AbortSignal.timeout(15000));
        await getDb().run('UPDATE native_operations SET cancel_requested=0 WHERE id=?', [request.operationId]);
      } catch { /* Maintenance retries cancellation. */ }
      throw error;
    }
    const metadata = { engineVersion: result.engineVersion, engineBuild: result.engineBuild, durationMs: result.durationMs, pageCount: result.pageCount, findings: result.findings, mappings: result.mappings };
    outputs.push({ buffer: Buffer.from(JSON.stringify(metadata)), format: 'json', mime: 'application/json', kind: 'native-report', reviewRequired: result.findings.some(f => f.severity !== 'info') });
    return outputs;
  }
  async inspect(buffer: Buffer, context: OperationContext) {
    const { result } = await this.run('inspect', buffer, this.sourceFormat, context);
    return { sourceVersion: result.sourceVersion, metadata: { findings: result.findings, mappings: result.mappings, engineVersion: result.engineVersion, engineBuild: result.engineBuild } };
  }
  async normalize(buffer: Buffer, context: OperationContext) {
    context = { ...context, signal: AbortSignal.any([context.signal, AbortSignal.timeout(this.deadlineMs)]) };
    const { request, result } = await this.run('normalize', buffer, this.sourceFormat, context);
    if (result.pageCount < 1 || !result.mappings.length) throw new Error('Native page mappings unavailable');
    const outputs = await this.outputs(request, result, context);
    const working = outputs.find(a => a.format === 'idml');
    if (!working || !outputs.some(a => a.kind === 'preview-source' && a.format === 'pdf') || !outputs.some(a => a.kind === 'metadata' && a.format === 'json')) throw new Error('Native normalization outputs incomplete');
    return { ...working, sourceVersion: result.sourceVersion, converter: 'indesign-server', converterVersion: `${result.engineVersion}/${result.engineBuild}`, artifacts: outputs.filter(a => a !== working) };
  }
  async export(buffer: Buffer, format: string, context: OperationContext) {
    context = { ...context, signal: AbortSignal.any([context.signal, AbortSignal.timeout(this.deadlineMs)]) };
    if (format !== 'idml') throw new Error('Native composition requires IDML');
    const { request, result } = await this.run('compose', buffer, format, context);
    if (result.pageCount < 1 || !result.mappings.length) throw new Error('Native page mappings unavailable');
    const outputs = await this.outputs(request, result, context);
    const primary = outputs.find(a => a.kind === 'primary' && a.format === 'indd');
    if (!primary || !outputs.some(a => a.format === 'idml') || !outputs.some(a => a.kind === 'preview-result' && a.format === 'pdf')) throw new Error('Native composition outputs incomplete');
    return [primary, ...outputs.filter(a => a !== primary)];
  }
  async preflight(outputs: ConversionResult[]) { return { reviewRequired: outputs.some(a => a.reviewRequired) }; }
}

/** Tombstones outlive jobs. Remote DELETE must cancel work, erase artifacts and reject late transfers. */
export async function cleanupNative(client: NativeClient): Promise<void> {
  for (const row of await getDb().all<{ id: string }>('SELECT id FROM native_operations WHERE cancel_requested=1 AND service_id=?', [client.serviceId])) {
    try {
      await client.cancel(row.id, AbortSignal.timeout(15000));
      await getDb().run('UPDATE native_operations SET cancel_requested=0 WHERE id=?', [row.id]);
    } catch { /* Keep cancellation intent. */ }
  }
  const rows = await getDb().all<{ job_id: string }>("SELECT DISTINCT job_id FROM native_operations WHERE service_id=? AND (state='cleanup' OR job_id NOT IN (SELECT id FROM jobs WHERE deleting=0 AND expires_at>?))", [client.serviceId, new Date().toISOString()]);
  for (const row of rows) {
    await getDb().run("UPDATE native_operations SET state='cleanup' WHERE job_id=?", [row.job_id]);
    try {
      await client.removeJob(row.job_id, AbortSignal.timeout(15000));
      await getDb().run('DELETE FROM native_operations WHERE job_id=? AND service_id=?', [row.job_id, client.serviceId]);
    } catch { /* Durable intent retried by host maintenance; worker TTL is the disconnected fallback. */ }
  }
}
