import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildServer } from '../src/server/app.js';
import { getDb, closeDb, initDb } from '../src/server/db.js';
import { identityAdapter, type LifecycleAdapter } from '../src/server/lifecycle.js';
import { translateDocument } from '../src/engine/index.js';
import type { Job } from '../src/server/types.js';
import { purgeExpiredOutputs } from '../src/server/retention.js';
import { finished, json, signUp, startServer, upload } from './support/server.js';
import { makeDocx, makePptx } from './support/ooxml.js';

const barrier = () => {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
};

test('export failure and restart retry use the paid checkpoint, with owner protected artifacts', async () => {
  let calls = 0, exports = 0;
  const adapter: LifecycleAdapter = { ...identityAdapter('docx'), async export(buffer, format, context) {
    if (++exports === 1) throw new Error('offline exporter failed');
    return identityAdapter('docx').export(buffer, format, context);
  } };
  let server = await startServer({ lifecycleAdapters: { docx: adapter }, translate: async (...args) => { calls++; return translateDocument(...args); } });
  const cookie = await signUp(server);
  const bob = await signUp(server, 'bob@example.com');
  const id = json(await upload(server, cookie, makeDocx())).id;
  try {
    assert.equal((await finished(server, cookie, id)).stage, 'export_failed');
    const before = await getDb().all('SELECT * FROM usage');
    assert.equal(calls, 1);
    await server.close();
    server = Object.assign(await buildServer({ logger: false, config: server.config, lifecycleAdapters: { docx: adapter }, translate: async () => { throw new Error('translation must not run'); } }), { dir: server.dir });
    const retry = await server.app.inject({ method: 'POST', url: `/api/jobs/${id}/retry`, headers: { cookie } });
    assert.equal(retry.statusCode, 200, retry.body);
    assert.equal((await finished(server, cookie, id)).status, 'done');
    assert.deepEqual(await getDb().all('SELECT * FROM usage'), before);
    const artifacts = json(await server.app.inject({ url: `/api/jobs/${id}/artifacts`, headers: { cookie } }));
    assert.ok(artifacts.some((a: any) => a.kind === 'translated-working'));
    for (const artifact of artifacts) {
      assert.equal(artifact.path, undefined);
      assert.equal((await server.app.inject({ url: artifact.download, headers: { cookie: bob } })).statusCode, 404);
      const download = await server.app.inject({ url: artifact.download, headers: { cookie } });
      assert.equal(download.statusCode, 200);
      assert.equal(download.rawPayload.length, artifact.size);
    }
  } finally { await server.close(); }
});

test('normalization and exports may differ from source and report actual MIME', async () => {
  const adapter: LifecycleAdapter = { ...identityAdapter('docx'), async normalize() {
    return { buffer: makePptx(), format: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', sourceVersion: 'synthetic-1', converter: 'offline-fixture', converterVersion: '1' };
  }, async export(buffer) { return [{ buffer, format: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }, { buffer: Buffer.from('%PDF-1.7\n'), format: 'pdf', mime: 'application/pdf' }]; } };
  const server = await startServer({ lifecycleAdapters: { docx: adapter } });
  try {
    const cookie = await signUp(server);
    const id = json(await upload(server, cookie, makeDocx())).id;
    const job = await finished(server, cookie, id);
    assert.equal(job.source_format, 'docx'); assert.equal(job.working_format, 'pptx');
    const download = await server.app.inject({ url: `/api/download/${id}`, headers: { cookie } });
    assert.match(String(download.headers['content-disposition']), /pptx/);
    assert.equal(download.headers['content-type'], 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    const raw = await getDb().get<Job>('SELECT * FROM jobs WHERE id=?', [id]);
    assert.equal(raw!.converter, 'offline-fixture');
  } finally { await server.close(); }
});

test('stale corrections are rejected and failed export retains the previous successful revision', async () => {
  let fail = false;
  const adapter: LifecycleAdapter = { ...identityAdapter('docx'), async export(...args) { if (fail) throw new Error('export unavailable'); return identityAdapter('docx').export(...args); } };
  const server = await startServer({ lifecycleAdapters: { docx: adapter } });
  try {
    const cookie = await signUp(server);
    const id = json(await upload(server, cookie, makeDocx())).id;
    await finished(server, cookie, id);
    const route = `/api/jobs/${id}/paragraphs/1`;
    const opened = json(await server.app.inject({ url: route, headers: { cookie } }));
    const newsBefore = json(await server.app.inject({ url: `/api/jobs/${id}/paragraphs`, headers: { cookie } }));
    const before = await server.app.inject({ url: `/api/download/${id}`, headers: { cookie } });
    fail = true;
    const edit = () => server.app.inject({ method: 'PUT', url: route, headers: { cookie }, payload: { revision: opened.revision, segments: [opened.segments[0].source.replace('Hello', 'Changed')] } });
    const responses = await Promise.all([edit(), edit()]);
    assert.deepEqual(responses.map(r => r.statusCode).sort(), [200, 409]);
    await server.workspace.idle();
    assert.equal(json(await server.app.inject({ url: `/api/jobs/${id}`, headers: { cookie } })).stage, 'export_failed');
    assert.deepEqual((await server.app.inject({ url: `/api/download/${id}`, headers: { cookie } })).rawPayload, before.rawPayload);
    fail = false;
    await server.app.inject({ method: 'POST', url: `/api/jobs/${id}/retry`, headers: { cookie } });
    await server.workspace.idle();
    const newsAfter = json(await server.app.inject({ url: `/api/jobs/${id}/paragraphs?since=${newsBefore.rev}`, headers: { cookie } }));
    assert.ok(newsAfter.rev > newsBefore.rev);
    assert.ok(newsAfter.paragraphs.some((p: any) => p.position === 1 && p.target.includes('Changed')));
    const after = json(await server.app.inject({ url: `/api/jobs/${id}`, headers: { cookie } }));
    assert.equal(after.published_revision, opened.revision + 1);
    assert.equal((await server.app.inject({ method: 'DELETE', url: `${route}/edit`, headers: { cookie }, payload: { revision: opened.revision } })).statusCode, 409);
  } finally { await server.close(); }
});

for (const action of ['delete', 'expire', 'account'] as const) test(`${action} during export prevents late publication`, async () => {
  const started = barrier(), done = barrier();
  const adapter: LifecycleAdapter = { ...identityAdapter('docx'), async export(...args) { started.release(); await done.promise; return identityAdapter('docx').export(...args); } };
  const server = await startServer({ lifecycleAdapters: { docx: adapter } });
  try {
    const cookie = await signUp(server);
    const id = json(await upload(server, cookie, makeDocx())).id;
    await started.promise;
    if (action === 'expire') {
      await getDb().run('UPDATE jobs SET expires_at=? WHERE id=?', ['2000-01-01', id]);
      await purgeExpiredOutputs(server.config.outputDir);
    } else {
      const result = await server.app.inject({ method: 'DELETE', url: action === 'account' ? '/api/account' : `/api/jobs/${id}`, headers: { cookie }, ...(action === 'account' ? { payload: { password: 'correct horse' } } : {}) });
      assert.equal(result.statusCode, 200, result.body);
    }
    done.release();
    await server.jobQueue.stop();
    assert.equal(await getDb().get('SELECT id FROM jobs WHERE id=?', [id]), undefined);
    const names = await readdir(server.config.outputDir);
    // The top-level directory may be empty after a late cleanup; no bytes survive.
    if (names.includes(`${id}.artifacts`)) assert.deepEqual(await readdir(path.join(server.config.outputDir, `${id}.artifacts`)), []);
    assert.equal(names.filter(n => n.startsWith(id) && !n.endsWith('.artifacts')).length, 0);
  } finally { done.release(); await server.close(); }
});

test('migration registers legacy files without rewriting bytes and is idempotent', async () => {
  const server = await startServer({ worker: false });
  const dir = server.dir;
  await server.close();
  const filename = path.join(dir, 'files', 'legacy.docx');
  const { writeFile } = await import('node:fs/promises');
  await writeFile(filename, makeDocx());
  const original = await readFile(filename), originalStat = await stat(filename);
  const database = new DatabaseSync(path.join(dir, 'app.db'));
  database.exec("INSERT INTO users (id,email) VALUES ('legacy','legacy@example.com'); INSERT INTO jobs (id,user_id,input_filename,output_filename,from_lang,to_lang,status,format,expires_at) VALUES ('legacy-job','legacy','legacy.docx','legacy.docx','en','ro','done','docx','2099-01-01');");
  database.close();
  try {
    for (let i = 0; i < 2; i++) { await initDb(); await closeDb(); }
    await initDb();
    assert.equal((await getDb().all('SELECT * FROM artifacts WHERE job_id=?', ['legacy-job'])).length, 2);
    assert.deepEqual(await readFile(filename), original);
    assert.equal((await stat(filename)).mtimeMs, originalStat.mtimeMs);
  } finally { await closeDb(); }
});

test('restart resumes interrupted export and an accepted correction without calling translation', async () => {
  let server = await startServer();
  const cookie = await signUp(server);
  const id = json(await upload(server, cookie, makeDocx())).id;
  await finished(server, cookie, id);
  const route = `/api/jobs/${id}/paragraphs/1`;
  let opened = json(await server.app.inject({ url: route, headers: { cookie } }));
  const initial = await getDb().get<Job>('SELECT * FROM jobs WHERE id=?', [id]);
  await server.close();
  // Model termination after durable translation checkpoint, before the publication transaction.
  const sqlite = new DatabaseSync(path.join(server.dir, 'app.db'));
  sqlite.prepare("UPDATE jobs SET status='running',output_filename=NULL,published_revision=0,stage='export' WHERE id=?").run(id);
  sqlite.close();
  server = Object.assign(await buildServer({ logger: false, config: server.config, translate: async () => { throw new Error('must not translate on recovery'); } }), { dir: server.dir });
  try {
    assert.equal((await finished(server, cookie, id)).status, 'done');
    const recovered = await getDb().get<Job>('SELECT * FROM jobs WHERE id=?', [id]);
    assert.equal(recovered!.translation_revision, initial!.translation_revision);
    await server.close();
    const db = new DatabaseSync(path.join(server.dir, 'app.db'));
    const data = JSON.parse(recovered!.translation_data!);
    data.paragraphs[1].segments[0].target = data.paragraphs[1].segments[0].source.replace('Hello', 'Recovered correction');
    data.paragraphs[1].state = 'edited';
    db.prepare("UPDATE jobs SET revision=revision+1,translation_data=?,checkpoint=NULL,updating=1 WHERE id=?").run(JSON.stringify(data), id);
    db.close();
    server = Object.assign(await buildServer({ logger: false, config: server.config, translate: async () => { throw new Error('must not translate corrections'); } }), { dir: server.dir });
    await server.workspace.idle();
    const job = json(await server.app.inject({ url: `/api/jobs/${id}`, headers: { cookie } }));
    assert.equal(job.published_revision, recovered!.revision + 1);
    opened = json(await server.app.inject({ url: route, headers: { cookie } }));
    assert.match(opened.segments[0].target, /Recovered correction/);
  } finally { await server.close(); }
});

test('a newer correction supersedes a slow failed export and revision artifacts remain immutable', async () => {
  let slow = false;
  const started = barrier(), done = barrier();
  const adapter: LifecycleAdapter = { ...identityAdapter('docx'), async export(...args) {
    if (slow) { slow = false; started.release(); await done.promise; throw new Error('superseded export failed'); }
    return identityAdapter('docx').export(...args);
  } };
  const server = await startServer({ lifecycleAdapters: { docx: adapter } });
  try {
    const cookie = await signUp(server), id = json(await upload(server, cookie, makeDocx())).id;
    await finished(server, cookie, id);
    const initial = await getDb().get<Job>('SELECT * FROM jobs WHERE id=?', [id]);
    const initialBytes = await readFile(path.join(server.config.outputDir, initial!.output_filename!));
    const route = `/api/jobs/${id}/paragraphs/1`;
    const edit = async (text: string) => {
      const paragraph = json(await server.app.inject({ url: route, headers: { cookie } }));
      const response = await server.app.inject({ method: 'PUT', url: route, headers: { cookie }, payload: { revision: paragraph.revision, segments: [paragraph.segments[0].source.replace('Hello', text)] } });
      assert.equal(response.statusCode, 200, response.body);
    };
    slow = true;
    await edit('Older correction'); await started.promise;
    await edit('Newest correction'); done.release();
    await server.workspace.idle();
    const job = json(await server.app.inject({ url: `/api/jobs/${id}`, headers: { cookie } }));
    assert.equal(job.published_revision, initial!.revision + 2);
    assert.deepEqual(await readFile(path.join(server.config.outputDir, initial!.output_filename!)), initialBytes);
    const { default: AdmZip } = await import('adm-zip');
    const download = await server.app.inject({ url: `/api/download/${id}`, headers: { cookie } });
    assert.match(new AdmZip(download.rawPayload).readAsText('word/document.xml'), /Newest correction/);
    const artifacts = await getDb().all<any>("SELECT * FROM artifacts WHERE job_id=? AND kind='primary'", [id]);
    assert.deepEqual(artifacts.map(a => a.revision).sort(), [initial!.revision, initial!.revision + 2]);
  } finally { done.release(); await server.close(); }
});

test('a quiesced database and artifact-directory backup restores downloads and corrections', async () => {
  const server = await startServer();
  const cookie = await signUp(server), id = json(await upload(server, cookie, makeDocx())).id;
  await finished(server, cookie, id);
  const original = await server.app.inject({ url: `/api/download/${id}`, headers: { cookie } });
  await server.close();
  const { cp, mkdtemp } = await import('node:fs/promises');
  const os = await import('node:os');
  const destination = await mkdtemp(path.join(os.tmpdir(), 'otter-restore-'));
  await cp(server.dir, destination, { recursive: true });
  process.env.DB_PATH = path.join(destination, 'app.db');
  const restored = await buildServer({ logger: false, config: { ...server.config, outputDir: path.join(destination, 'files') } });
  try {
    const download = await restored.app.inject({ url: `/api/download/${id}`, headers: { cookie } });
    assert.equal(download.statusCode, 200);
    assert.deepEqual(download.rawPayload, original.rawPayload);
    const paragraph = json(await restored.app.inject({ url: `/api/jobs/${id}/paragraphs/1`, headers: { cookie } }));
    assert.ok(paragraph.segments.length);
  } finally { await restored.close(); }
});

test('preflight failure publishes no partial set; required review is a successful draft', async () => {
  let fail = true;
  const operationIds: string[] = [];
  const adapter: LifecycleAdapter = { ...identityAdapter('docx'), async export(...args) {
    operationIds.push(args[2].id);
    return [...await identityAdapter('docx').export(...args), { buffer: Buffer.from('%PDF-1.7\n'), format: 'pdf', mime: 'application/pdf' }];
  }, async preflight() { if (fail) throw new Error('injected preflight failure'); return { reviewRequired: true }; } };
  const server = await startServer({ lifecycleAdapters: { docx: adapter } });
  try {
    const cookie = await signUp(server), id = json(await upload(server, cookie, makeDocx())).id;
    await finished(server, cookie, id);
    assert.equal((await getDb().all("SELECT * FROM artifacts WHERE job_id=? AND kind IN ('primary','export-1')", [id])).length, 0);
    fail = false;
    await server.app.inject({ method: 'POST', url: `/api/jobs/${id}/retry`, headers: { cookie } });
    const job = await finished(server, cookie, id);
    assert.equal(job.status, 'done'); assert.equal(job.review_state, 'review_required');
    assert.equal(operationIds[0], operationIds[1], 'idempotency key survives retries');
    const row = await getDb().get<Job>('SELECT * FROM jobs WHERE id=?', [id]);
    await server.workspace.setChecked(row!, 'synthetic', true, job.revision);
    assert.equal((await getDb().get<Job>('SELECT * FROM jobs WHERE id=?', [id]))!.review_state, 'review_required');
  } finally { await server.close(); }
});

test('retention removes abandoned job operation files and preserves active operations and unrelated files', async () => {
  const server = await startServer({ worker: false });
  try {
    const cookie = await signUp(server), id = json(await upload(server, cookie, makeDocx())).id;
    const job = await getDb().get<Job>('SELECT * FROM jobs WHERE id=?', [id]);
    const operation = await server.workspace.lifecycle.operation(job!, 'export');
    const { mkdir, writeFile, utimes } = await import('node:fs/promises');
    const abandoned = path.join(server.config.outputDir, `${id}.artifacts`, 'abandoned');
    await mkdir(abandoned); await writeFile(path.join(abandoned, 'worker.tmp'), 'synthetic');
    await utimes(abandoned, new Date(0), new Date(0));
    await writeFile(path.join(server.config.outputDir, 'unrelated.txt'), 'keep');
    await purgeExpiredOutputs(server.config.outputDir);
    assert.ok((await stat(path.join(server.config.outputDir, operation.directory))).isDirectory());
    await assert.rejects(stat(abandoned), { code: 'ENOENT' });
    assert.equal(await readFile(path.join(server.config.outputDir, 'unrelated.txt'), 'utf8'), 'keep');
    operation.release();
  } finally { await server.close(); }
});

test('restart marks incomplete translation explicitly interrupted without automatic provider calls', async () => {
  const server = await startServer({ worker: false });
  const cookie = await signUp(server), id = json(await upload(server, cookie, makeDocx())).id;
  await getDb().run("UPDATE jobs SET status='running',stage='translate' WHERE id=?", [id]);
  await server.close();
  const recovered = await buildServer({ logger: false, config: server.config, translate: async () => { throw new Error('incomplete work must require explicit retry'); } });
  try {
    const job = json(await recovered.app.inject({ url: `/api/jobs/${id}`, headers: { cookie } }));
    assert.equal(job.status, 'failed'); assert.equal(job.stage, 'interrupted');
  } finally { await recovered.close(); }
});

test('deletion while a correction exports removes all historical revisions and late results', async () => {
  let slow = false;
  const started = barrier(), done = barrier();
  const adapter: LifecycleAdapter = { ...identityAdapter('docx'), async export(...args) {
    if (slow) { started.release(); await done.promise; }
    return identityAdapter('docx').export(...args);
  } };
  const server = await startServer({ lifecycleAdapters: { docx: adapter } });
  try {
    const cookie = await signUp(server), id = json(await upload(server, cookie, makeDocx())).id;
    await finished(server, cookie, id);
    const route = `/api/jobs/${id}/paragraphs/1`;
    const paragraph = json(await server.app.inject({ url: route, headers: { cookie } }));
    slow = true;
    const edit = await server.app.inject({ method: 'PUT', url: route, headers: { cookie }, payload: { revision: paragraph.revision, segments: [paragraph.segments[0].source.replace('Hello', 'Deleted correction')] } });
    assert.equal(edit.statusCode, 200);
    await started.promise;
    assert.equal((await server.app.inject({ method: 'DELETE', url: `/api/jobs/${id}`, headers: { cookie } })).statusCode, 200);
    done.release(); await server.workspace.idle();
    assert.equal((await readdir(server.config.outputDir)).filter(file => file.startsWith(id)).length, 0);
    assert.equal((await getDb().all('SELECT * FROM artifacts WHERE job_id=?', [id])).length, 0);
  } finally { done.release(); await server.close(); }
});
