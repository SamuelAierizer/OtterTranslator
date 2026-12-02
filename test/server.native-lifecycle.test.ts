import { test } from 'node:test';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import { NativeClient, digest, type NativeArtifact, type NativeRequest, type NativeResult } from '../src/server/native/client.js';
import { NativeAdapter, cleanupNative } from '../src/server/native/adapter.js';
import { buildServer } from '../src/server/app.js';
import { getDb } from '../src/server/db.js';
import { translateDocument } from '../src/engine/index.js';
import { finished, json, signUp, startServer, upload } from './support/server.js';
function fixture() {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/vnd.adobe.indesign-idml-package'));
  zip.addFile('designmap.xml', Buffer.from('<Document xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging"><idPkg:Story src="Stories/s.xml"/></Document>'));
  zip.addFile('Stories/s.xml', Buffer.from('<Story Self="s"><ParagraphStyleRange><CharacterStyleRange><Content>Hello world</Content></CharacterStyleRange></ParagraphStyleRange></Story>'));
  return zip.toBuffer();
}
/** Stateful private protocol fake: synthetic bytes are never native qualification. */
function worker() {
  const bytes = new Map<string, Buffer>();
  const operations = new Map<string, NativeResult>();
  const requests: NativeRequest[] = [];
  let loseCompose = true, cleanupFails = false, foreign = false, running = false, composeRunning = false, omitPdf = false;
  const cancellations: string[] = [];
  const deleted = new Set<string>();
  const add = (buffer: Buffer, format: string, kind: string): NativeArtifact => {
    const id = digest(buffer); bytes.set(id, buffer);
    return { id, format, kind, mime: ({ idml: 'application/vnd.adobe.indesign-idml-package', pdf: 'application/pdf', indd: 'application/x-indesign', json: 'application/json' })[format]!, size: buffer.length, sha256: id };
  };
  const client = new NativeClient({ endpoint: 'https://worker.invalid', token: 'offline', engineVersion: 'synthetic', engineBuild: 'fixture-only' }, async (url, init) => {
    const u = new URL(String(url)); const parts = u.pathname.split('/');
    if (u.pathname === '/v1/health') return Response.json({ protocol: 1, engineVersion: 'synthetic', engineBuild: 'fixture-only', operations: ['inspect','normalize','compose'], maxConcurrency: 1 });
    if (init?.method === 'DELETE') {
      if (cleanupFails) throw new Error('offline');
      deleted.add(parts[3]); return new Response(null, { status: 204 });
    }
    if (parts[2] === 'cancellations') { cancellations.push(parts[3]); return new Response(null, { status: 204 }); }
    if (parts[2] === 'jobs') {
      if (deleted.has(parts[3])) return new Response(null, { status: 410 });
      return Response.json(add(Buffer.from(init!.body as any), u.searchParams.get('format')!, 'input'));
    }
    if (parts[2] === 'operations' && parts[4] === 'artifacts') return new Response(bytes.get(parts[5])!);
    if (init?.method === 'GET') return Response.json((running || (composeRunning && requests.find(r => r.operationId === parts[3])?.operation === 'compose')) ? { ...operations.get(parts[3]), state: 'running' } : operations.get(parts[3]));
    const r = JSON.parse(String(init!.body)) as NativeRequest; requests.push(r);
    let result = operations.get(r.operationId);
    if (!result) {
      const artifacts = r.operation === 'inspect' ? [] : r.operation === 'normalize'
        ? [add(bytes.get(r.inputs[0].id)!, 'idml', 'idml'), add(Buffer.from('%PDF-1.7 source synthetic'), 'pdf', 'preview-source'), add(Buffer.from('{}'), 'json', 'metadata')]
        : [add(Buffer.from('synthetic INDD; not a native document'), 'indd', 'primary'), add(bytes.get(r.inputs[0].id)!, 'idml', 'idml'), add(Buffer.from('%PDF-1.7 result synthetic'), 'pdf', 'preview-result')];
      result = { protocol: 1, operationId: r.operationId, jobId: r.jobId, revision: r.revision, state: 'complete', engineVersion: 'synthetic', engineBuild: 'fixture-only', durationMs: 1, pageCount: 1, sourceVersion: 'synthetic-source', artifacts, findings: [{ code: 'missing-font', severity: 'warning', story: 's', frame: 'f', page: '1' }], mappings: [{ story: 's', frame: 'f', page: '1' }] };
      operations.set(r.operationId, result);
    }
    if (composeRunning && r.operation === 'compose') return Response.json({ ...result, state: 'running' });
    if (r.operation === 'compose' && loseCompose) { loseCompose = false; throw new Error('lost response after completion'); }
    if (omitPdf && r.operation === 'compose') return Response.json({ ...result, artifacts: result.artifacts.filter(a => a.kind !== 'preview-result') });
    return Response.json(foreign ? { ...result, jobId: 'foreign' } : running ? { ...result, state: 'running' } : result);
  });
  return { client, requests, operations, deleted, cancellations, setIncomplete(v: boolean) { omitPdf = v; loseCompose = false; }, setComposeRunning() { composeRunning = true; loseCompose = false; }, setRunning(v: boolean) { running = v; }, setCleanupFailure(v: boolean) { cleanupFails = v; }, setForeign(v: boolean) { foreign = v; } };
}

test('native export response loss and restart reuse checkpoint/operation; PDFs and artifacts stay owner protected', async () => {
  const w = worker(); const adapter = new NativeAdapter(w.client, 'idml'); let calls = 0;
  let server = await startServer({ config: { experimentalIdml: true, preview: false }, lifecycleAdapters: { idml: adapter }, translate: async (...args) => { calls++; return translateDocument(...args); } });
  try {
    const cookie = await signUp(server); const bob = await signUp(server, 'bob@example.com');
    const id = json(await upload(server, cookie, fixture(), 'fixture.idml')).id;
    assert.equal((await finished(server, cookie, id)).stage, 'export_failed');
    const usage = await getDb().all('SELECT * FROM usage');
    const compose = w.requests.find(r => r.operation === 'compose')!;
    assert.equal(compose.targetLanguage, 'ro');
    await server.close();
    server = Object.assign(await buildServer({ logger: false, config: server.config, lifecycleAdapters: { idml: new NativeAdapter(w.client, 'idml') }, translate: async () => { throw new Error('provider must not run'); } }), { dir: server.dir });
    assert.equal((await server.app.inject({ method: 'POST', url: `/api/jobs/${id}/retry`, headers: { cookie } })).statusCode, 200);
    const job = await finished(server, cookie, id);
    assert.equal(job.status, 'done'); assert.equal(job.review_state, 'review_required'); assert.equal(job.converter_version, 'synthetic/fixture-only');
    assert.equal(calls, 1); assert.deepEqual(await getDb().all('SELECT * FROM usage'), usage);
    const submissions = w.requests.filter(r => r.operation === 'compose');
    assert.equal(submissions.length, 2); assert.deepEqual(submissions[0], submissions[1]);
    const preview = json(await server.app.inject({ url: `/api/jobs/${id}/preview`, headers: { cookie } }));
    assert.equal(preview.source, 'ready'); assert.equal(preview.result, 'ready');
    for (const side of ['source', 'result']) {
      const url = `/api/jobs/${id}/preview/${side}.pdf`;
      assert.equal((await server.app.inject({ url, headers: { cookie: bob } })).statusCode, 404);
      assert.match((await server.app.inject({ url, headers: { cookie } })).body, /synthetic/);
    }
    const artifacts = json(await server.app.inject({ url: `/api/jobs/${id}/artifacts`, headers: { cookie } }));
    assert.ok(artifacts.some((a: any) => a.kind === 'native-inspection'));
    assert.ok(artifacts.some((a: any) => a.kind === 'native-report'));
    assert.equal((await server.app.inject({ url: `/api/download/${id}`, headers: { cookie } })).headers['content-type'], 'application/x-indesign');
    const paragraphs = json(await server.app.inject({ url: `/api/jobs/${id}/paragraphs`, headers: { cookie } }));
    assert.ok(paragraphs.paragraphs.length);
    const route = `/api/jobs/${id}/paragraphs/${paragraphs.paragraphs[0].position}`;
    const opened = json(await server.app.inject({ url: route, headers: { cookie } }));
    const edit = await server.app.inject({ method: 'PUT', url: route, headers: { cookie }, payload: { revision: opened.revision, segments: ['Changed synthetic paragraph'] } });
    assert.equal(edit.statusCode, 200, edit.body);
    await server.workspace.idle();
    assert.equal((await server.app.inject({ method: 'PUT', url: route, headers: { cookie }, payload: { revision: opened.revision, segments: ['Stale'] } })).statusCode, 409);
    const edited = json(await server.app.inject({ url: route, headers: { cookie } }));
    const undo = await server.app.inject({ method: 'DELETE', url: `${route}/edit`, headers: { cookie }, payload: { revision: edited.revision } });
    assert.equal(undo.statusCode, 200, undo.body);
    await server.workspace.idle();
    assert.deepEqual(await getDb().all('SELECT * FROM usage'), usage);
    assert.equal(w.requests.filter(r => r.operation === 'compose').length, 4);
    assert.equal(new Set(w.requests.filter(r => r.operation === 'compose').map(r => r.operationId)).size, 3);
    w.setCleanupFailure(true);
    assert.equal((await server.app.inject({ method: 'DELETE', url: `/api/jobs/${id}`, headers: { cookie } })).statusCode, 200);
    await cleanupNative(w.client);
    assert.ok((await getDb().all("SELECT * FROM native_operations WHERE state='cleanup'")).length);
    let wrongServiceCalls = 0;
    await cleanupNative(new NativeClient({ endpoint: 'https://other.invalid', token: 'offline', engineVersion: 'synthetic', engineBuild: 'fixture-only' }, async () => { wrongServiceCalls++; return new Response(null, { status: 204 }); }));
    assert.equal(wrongServiceCalls, 0);
    assert.ok((await getDb().all('SELECT * FROM native_operations')).length);
    w.setCleanupFailure(false); await cleanupNative(w.client);
    assert.equal((await getDb().all('SELECT * FROM native_operations')).length, 0); assert.ok(w.deleted.has(id));
  } finally { await server.close(); }
});

test('native journal rejects conflicting input and retains retryable contract failures', async () => {
  const w = worker(); const server = await startServer({ worker: false });
  try {
    const cookie = await signUp(server);
    // Use an ordinary queued job only to exercise the durable journal, without provider work.
    const { makeDocx } = await import('./support/ooxml.js');
    const id = json(await upload(server, cookie, makeDocx())).id;
    const adapter = new NativeAdapter(w.client, 'idml');
    const context = { id: 'stable', jobId: id, revision: 0, targetLanguage: 'ro', signal: new AbortController().signal };
    await adapter.inspect(fixture(), context);
    await assert.rejects(adapter.inspect(Buffer.from('changed'), context), /identity conflict/);
    w.setForeign(true);
    await assert.rejects(adapter.inspect(fixture(), { ...context, id: 'other' }), /Invalid native worker response/);
    const journal = await getDb().all('SELECT * FROM native_operations');
    assert.ok(journal.some((r: any) => r.state === 'retryable'));
    assert.ok(journal.every((r: any) => !JSON.stringify(r).includes('Hello world')));
  } finally { await server.close(); }
});


test('native polling deadline and cancellation send stable cancellation IDs and leave retryable work', async () => {
  const w = worker(); w.setRunning(true);
  const server = await startServer({ worker: false });
  try {
    const cookie = await signUp(server);
    const { makeDocx } = await import('./support/ooxml.js');
    const id = json(await upload(server, cookie, makeDocx())).id;
    const context = { id: 'timeout', jobId: id, revision: 0, targetLanguage: 'ro', signal: new AbortController().signal };
    await assert.rejects(new NativeAdapter(w.client, 'idml', 20).inspect(fixture(), context));
    assert.ok(w.cancellations.includes(digest(Buffer.from('timeout:inspect'))));
    const controller = new AbortController();
    const pending = new NativeAdapter(w.client, 'idml').inspect(fixture(), { ...context, id: 'cancel', signal: controller.signal });
    const timer = setTimeout(() => controller.abort(), 20);
    try { await assert.rejects(pending); } finally { clearTimeout(timer); }
    assert.ok(w.cancellations.includes(digest(Buffer.from('cancel:inspect'))));
    assert.equal((await getDb().all("SELECT * FROM native_operations WHERE state='retryable'")).length, 2);
  } finally { await server.close(); }
});


test('deleting during native composition cancels remote work and prevents late publication', async () => {
  const w = worker(); w.setComposeRunning();
  const server = await startServer({ config: { experimentalIdml: true, preview: false }, lifecycleAdapters: { idml: new NativeAdapter(w.client, 'idml') } });
  try {
    const cookie = await signUp(server);
    const id = json(await upload(server, cookie, fixture(), 'fixture.idml')).id;
    const until = Date.now() + 5000;
    while (!w.requests.some(r => r.operation === 'compose')) {
      assert.ok(Date.now() < until); await new Promise(resolve => setTimeout(resolve, 10));
    }
    const compose = w.requests.find(r => r.operation === 'compose')!;
    assert.equal((await server.app.inject({ method: 'DELETE', url: `/api/jobs/${id}`, headers: { cookie } })).statusCode, 200);
    await cleanupNative(w.client);
    assert.equal((await getDb().all('SELECT * FROM artifacts WHERE job_id=?', [id])).length, 0);
    assert.ok(w.deleted.has(id)); assert.ok(w.cancellations.includes(compose.cancellationId));
    assert.equal((await server.app.inject({ url: `/api/download/${id}`, headers: { cookie } })).statusCode, 404);
  } finally { await server.close(); }
});


test('incomplete native output sets stay unpublished and retry without translation charges', async () => {
  const w = worker(); w.setIncomplete(true); let calls = 0;
  const server = await startServer({ config: { experimentalIdml: true, preview: false }, lifecycleAdapters: { idml: new NativeAdapter(w.client, 'idml') }, translate: async (...args) => { calls++; return translateDocument(...args); } });
  try {
    const cookie = await signUp(server);
    const id = json(await upload(server, cookie, fixture(), 'fixture.idml')).id;
    assert.equal((await finished(server, cookie, id)).stage, 'export_failed');
    assert.equal((await getDb().all("SELECT * FROM artifacts WHERE job_id=? AND kind IN ('primary','preview-result')", [id])).length, 0);
    const usage = await getDb().all('SELECT * FROM usage');
    w.setIncomplete(false);
    assert.equal((await server.app.inject({ method: 'POST', url: `/api/jobs/${id}/retry`, headers: { cookie } })).statusCode, 200);
    assert.equal((await finished(server, cookie, id)).status, 'done');
    assert.equal(calls, 1); assert.deepEqual(await getDb().all('SELECT * FROM usage'), usage);
  } finally { await server.close(); }
});
