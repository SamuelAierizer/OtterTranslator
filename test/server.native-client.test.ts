import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NativeClient, digest, type NativeRequest } from '../src/server/native/client.js';
const config = { endpoint: 'https://worker.invalid', token: 'test-secret', engineVersion: 'fixture', engineBuild: 'fixture-1' };
const signal = () => new AbortController().signal;
const data = Buffer.from('%PDF-1.7 synthetic');
const a = { id: 'opaque', kind: 'preview-result', format: 'pdf', mime: 'application/pdf', size: data.length, sha256: digest(data) };
const request: NativeRequest = { protocol: 1, operationId: 'operation', jobId: 'job', revision: 1, cancellationId: 'cancel', operation: 'compose', targetLanguage: 'ro', expiresAt: '2026-12-09T00:00:00.000Z', inputs: [{ ...a, kind: 'input' }] };
const result = { protocol: 1, operationId: 'operation', jobId: 'job', revision: 1, state: 'complete', engineVersion: 'fixture', engineBuild: 'fixture-1', durationMs: 1, pageCount: 1, sourceVersion: null, artifacts: [a], findings: [], mappings: [] };
function client(value: unknown) { return new NativeClient(config, async () => Response.json(value)); }

test('native protocol authenticates only to configured origin and verifies artifact bytes', async () => {
  const c = new NativeClient(config, async (url, init) => {
    assert.equal(new URL(String(url)).origin, config.endpoint);
    assert.equal((init!.headers as any).authorization, 'Bearer test-secret');
    assert.equal(init!.redirect, 'error');
    return String(url).includes('/artifacts/') ? new Response(data) : Response.json(result);
  });
  assert.deepEqual(await c.submit(request, signal()), result);
  assert.deepEqual(await c.download(request, a, signal()), data);
  await assert.rejects(c.download(request, { ...a, sha256: '0'.repeat(64) }, signal()));
});
test('native protocol rejects scripts, paths, ownership mismatches, engine mismatches and invalid findings', async () => {
  for (const change of [{ engineVersion: 'other' }, { engineBuild: 'other' }, { jobId: 'foreign' }, { revision: 2 }, { pageCount: 301 }, { operationId: 'foreign' }, { script: 'arbitrary' }, { artifacts: [{ ...a, id: '../file' }] }, { artifacts: [{ ...a, id: undefined }] }, { artifacts: [{ ...a, size: -1 }] }, { artifacts: [{ ...a, format: undefined, mime: undefined }] }, { findings: [{ code: 'missing-font', severity: 'warning', text: 'document text' }] }, { mappings: [{ page: '1' }] }]) {
    await assert.rejects(client({ ...result, ...change }).submit(request, signal()));
  }
  await assert.rejects(client(result).submit({ ...request, script: 'bad' } as any, signal()));
  await assert.rejects(client(result).submit({ ...request, operationId: '../path' }, signal()));
  assert.throws(() => new NativeClient({ ...config, endpoint: 'http://worker.invalid' }));
  assert.throws(() => new NativeClient({ ...config, endpoint: 'https://user:pass@worker.invalid' }));
});
test('health requires exact engine and one licensed conversion slot', async () => {
  const h = { protocol: 1, engineVersion: 'fixture', engineBuild: 'fixture-1', operations: ['inspect','normalize','compose'], maxConcurrency: 1 };
  assert.equal((await client(h).health(signal())).engineBuild, 'fixture-1');
  for (const change of [{ maxConcurrency: 2 }, { operations: ['inspect'] }, { engineBuild: 'other' }]) await assert.rejects(client({ ...h, ...change }).health(signal()));
});
test('private transfer bounds streaming responses, rejects redirects and redacts worker errors', async () => {
  const c = new NativeClient({ ...config, artifactBytes: 4 }, async () => new Response(data));
  await assert.rejects(c.download(request, { ...a, size: 4 }, signal()), /rejected/);
  const bad = new NativeClient(config, async () => { throw new Error('test-secret private document text'); });
  await assert.rejects(bad.submit(request, signal()), error => !String(error).includes('test-secret') && !String(error).includes('document text'));
  await assert.rejects(new NativeClient(config, async () => new Response(null, { status: 302, headers: { location: 'https://foreign.invalid' } })).submit(request, signal()));
});
test('native request deadline and caller cancellation terminate pending transport', async () => {
  const pending: typeof fetch = async (_url, init) => new Promise((_resolve, reject) => {
    if (init?.signal?.aborted) reject(new Error('aborted'));
    init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
  // Keep the event loop alive while AbortSignal.timeout (an unreferenced timer) fires.
  const keepAlive = setInterval(() => {}, 1000);
  try {
    await assert.rejects(new NativeClient({ ...config, timeoutMs: 10 }, pending).health(signal()), /unavailable/);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(new NativeClient(config, pending).health(controller.signal), /cancelled/);
  } finally { clearInterval(keepAlive); }
});
