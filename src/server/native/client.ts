/** Private, versioned protocol. This client never exposes Adobe's script execution API. */
import { createHash } from 'node:crypto';

export type NativeOperation = 'inspect' | 'normalize' | 'compose';
export interface NativeArtifact { id: string; kind: string; format: string; mime: string; size: number; sha256: string }
export interface NativeFinding { code: string; severity: 'info' | 'warning' | 'error'; story?: string; page?: string; frame?: string }
export interface NativeMapping { story: string; frame: string; page: string; paragraph?: string }
export interface NativeRequest {
  protocol: 1; operationId: string; operation: NativeOperation; jobId: string; revision: number;
  cancellationId: string; targetLanguage: string; expiresAt: string; inputs: NativeArtifact[];
}
export interface NativeResult {
  protocol: 1; operationId: string; jobId: string; revision: number;
  state: 'queued' | 'running' | 'complete' | 'failed' | 'cancelled';
  engineVersion: string; engineBuild: string; durationMs: number; pageCount: number;
  sourceVersion: string | null; artifacts: NativeArtifact[]; findings: NativeFinding[]; mappings: NativeMapping[];
}
export interface NativeConfig { endpoint: string; token: string; engineVersion: string; engineBuild: string; timeoutMs?: number; artifactBytes?: number }
const opaque = /^[a-zA-Z0-9_-]{1,160}$/;
const isId = (value: unknown): value is string => typeof value === 'string' && opaque.test(value);
const kinds = new Set(['input', 'primary', 'idml', 'preview-source', 'preview-result', 'metadata', 'preflight', 'mappings']);
const mimes: Record<string, string> = { indd: 'application/x-indesign', idml: 'application/vnd.adobe.indesign-idml-package', pdf: 'application/pdf', json: 'application/json' };
export const digest = (buffer: Buffer): string => createHash('sha256').update(buffer).digest('hex');
function invalid(): never { throw new Error('Invalid native worker response'); }
function object(value: unknown): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, any>;
}
function keys(value: Record<string, any>, allowed: string[]): void { if (Object.keys(value).some(key => !allowed.includes(key))) invalid(); }
function bounded(value: unknown): value is string { return typeof value === 'string' && value.length > 0 && value.length <= 160 && !/[\x00-\x1f]/.test(value); } // eslint-disable-line no-control-regex
export function artifact(value: unknown, limit: number): NativeArtifact {
  const a = object(value); keys(a, ['id', 'kind', 'format', 'mime', 'size', 'sha256']);
  if (!isId(a.id) || !kinds.has(a.kind) || typeof a.format !== 'string' || !Object.hasOwn(mimes, a.format) || mimes[a.format] !== a.mime || !Number.isSafeInteger(a.size) || a.size < 0 || a.size > limit || !/^[a-f0-9]{64}$/.test(a.sha256)) invalid();
  return a as NativeArtifact;
}
export class NativeClient {
  readonly limit: number;
  readonly serviceId: string;
  private endpoint: string;
  constructor(private config: NativeConfig, private fetcher: typeof fetch = fetch) {
    const url = new URL(config.endpoint);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Native endpoint must be an HTTPS origin');
    if (!config.token || !bounded(config.engineVersion) || !bounded(config.engineBuild)) throw new Error('Native credentials and exact engine version/build are required');
    this.endpoint = url.origin;
    this.serviceId = digest(Buffer.from(url.origin));
    this.limit = config.artifactBytes ?? 100 * 1024 * 1024;
  }
  private async request(route: string, method: string, signal: AbortSignal, body?: string | Buffer, cap = 1024 * 1024): Promise<Buffer> {
    const timeout = AbortSignal.timeout(this.config.timeoutMs ?? 15000);
    const combined = AbortSignal.any([signal, timeout]);
    try {
      const response = await this.fetcher(this.endpoint + '/v1/' + route, { method, signal: combined, redirect: 'error', headers: { authorization: `Bearer ${this.config.token}`, 'content-type': typeof body === 'string' ? 'application/json' : 'application/octet-stream' }, body: body as any });
      if (!response.ok) throw new Error(`Native worker HTTP ${response.status}`);
      if (Number(response.headers.get('content-length')) > cap) throw new Error('Native response exceeds limit');
      const chunks: Buffer[] = []; let size = 0;
      if (!response.body) return Buffer.alloc(0);
      const reader = response.body.getReader();
      try {
        for (;;) {
          combined.throwIfAborted();
          const { done, value } = await reader.read(); if (done) break;
          size += value.byteLength;
          if (size > cap) throw new Error('Native response exceeds limit');
          chunks.push(Buffer.from(value));
        }
      } finally { await reader.cancel().catch(() => {}); }
      return Buffer.concat(chunks);
    } catch { throw new Error(signal.aborted ? 'Native operation cancelled' : 'Native worker unavailable or response rejected'); }
  }
  private json(buffer: Buffer): unknown { try { return JSON.parse(buffer.toString()); } catch { return invalid(); } }
  async health(signal: AbortSignal) {
    const value = object(this.json(await this.request('health', 'GET', signal)));
    keys(value, ['protocol', 'engineVersion', 'engineBuild', 'operations', 'maxConcurrency']);
    if (value.protocol !== 1 || value.engineVersion !== this.config.engineVersion || value.engineBuild !== this.config.engineBuild || value.maxConcurrency !== 1 || !Array.isArray(value.operations) || ['inspect', 'normalize', 'compose'].some(op => !value.operations.includes(op))) invalid();
    return { engineVersion: value.engineVersion as string, engineBuild: value.engineBuild as string };
  }
  async upload(job: string, buffer: Buffer, format: string, signal: AbortSignal): Promise<NativeArtifact> {
    if (!isId(job) || !Object.hasOwn(mimes, format) || buffer.length > this.limit) throw new Error('Invalid native input');
    const a = artifact(this.json(await this.request(`jobs/${job}/artifacts/${digest(buffer)}?format=${format}`, 'PUT', signal, buffer)), this.limit);
    if (a.sha256 !== digest(buffer) || a.size !== buffer.length || a.format !== format || a.kind !== 'input') invalid();
    return a;
  }
  private result(value: unknown, request: NativeRequest): NativeResult {
    const r = object(value);
    keys(r, ['protocol', 'operationId', 'jobId', 'revision', 'state', 'engineVersion', 'engineBuild', 'durationMs', 'pageCount', 'sourceVersion', 'artifacts', 'findings', 'mappings']);
    if (r.protocol !== 1 || r.operationId !== request.operationId || r.jobId !== request.jobId || r.revision !== request.revision || r.engineVersion !== this.config.engineVersion || r.engineBuild !== this.config.engineBuild || !['queued','running','complete','failed','cancelled'].includes(r.state) || !Number.isSafeInteger(r.durationMs) || r.durationMs < 0 || !Number.isSafeInteger(r.pageCount) || r.pageCount < 0 || r.pageCount > 300 || !(r.sourceVersion === null || bounded(r.sourceVersion))) invalid();
    if (!Array.isArray(r.artifacts) || r.artifacts.length > 12 || !Array.isArray(r.findings) || r.findings.length > 10000 || !Array.isArray(r.mappings) || r.mappings.length > 100000) invalid();
    r.artifacts.forEach((a: unknown) => artifact(a, this.limit));
    if (r.artifacts.reduce((sum: number, a: NativeArtifact) => sum + a.size, 0) > 1024 * 1024 * 1024) invalid();
    if (new Set(r.artifacts.map((a: NativeArtifact) => a.id)).size !== r.artifacts.length) invalid();
    for (const f of r.findings) { keys(object(f), ['code','severity','story','page','frame']); if (!isId(f.code) || !['info','warning','error'].includes(f.severity) || ['story','page','frame'].some(k => f[k] !== undefined && !bounded(f[k]))) invalid(); }
    for (const m of r.mappings) { keys(object(m), ['story','frame','page','paragraph']); if (!['story','frame','page'].every(k => bounded(m[k])) || (m.paragraph !== undefined && !bounded(m.paragraph))) invalid(); }
    return r as NativeResult;
  }
  async submit(request: NativeRequest, signal: AbortSignal): Promise<NativeResult> {
    keys(object(request), ['protocol','operationId','operation','jobId','revision','cancellationId','targetLanguage','expiresAt','inputs']);
    if (request.protocol !== 1 || !isId(request.operationId) || !isId(request.jobId) || !isId(request.cancellationId) || !['inspect','normalize','compose'].includes(request.operation) || !Number.isSafeInteger(request.revision) || request.revision < 0 || !/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(request.targetLanguage) || (!Array.isArray(request.inputs) || request.inputs.length !== 1) || typeof request.expiresAt !== 'string' || !Number.isFinite(Date.parse(request.expiresAt))) throw new Error('Invalid native operation');
    request.inputs.forEach(a => { artifact(a, this.limit); if (a.kind !== 'input') throw new Error('Invalid native input'); });
    return this.result(this.json(await this.request('operations', 'POST', signal, JSON.stringify(request))), request);
  }
  async status(request: NativeRequest, signal: AbortSignal): Promise<NativeResult> {
    if (!isId(request.operationId)) throw new Error('Invalid operation ID');
    return this.result(this.json(await this.request(`operations/${request.operationId}`, 'GET', signal)), request);
  }
  async download(request: NativeRequest, a: NativeArtifact, signal: AbortSignal): Promise<Buffer> {
    artifact(a, this.limit);
    if (!isId(request.operationId)) throw new Error('Invalid operation ID');
    const buffer = await this.request(`operations/${request.operationId}/artifacts/${a.id}`, 'GET', signal, undefined, this.limit);
    if (buffer.length !== a.size || digest(buffer) !== a.sha256) invalid();
    return buffer;
  }
  async cancel(id: string, signal: AbortSignal): Promise<void> {
    if (!isId(id)) throw new Error('Invalid cancellation ID');
    await this.request(`cancellations/${id}`, 'PUT', signal, '{}');
  }
  async removeJob(job: string, signal: AbortSignal): Promise<void> {
    if (!isId(job)) throw new Error('Invalid job ID');
    await this.request(`jobs/${job}`, 'DELETE', signal);
  }
}
