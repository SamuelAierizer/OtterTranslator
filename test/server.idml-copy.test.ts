import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { translateDocument } from '../src/engine/index.js';
import { buildServer, downloadName } from '../src/server/app.js';
import { identityAdapter } from '../src/server/lifecycle.js';
import { getDb } from '../src/server/db.js';
import type { Job } from '../src/server/types.js';
import { finished, json, signUp, startServer, upload } from './support/server.js';
import { makeIdml, offlineIdmlBackend } from './support/idml.js';

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
test('IDML copies retain source and structures through review, correction, undo and restart retry', async () => {
  let calls = 0, fail = false;
  const adapter = { ...identityAdapter('idml'), async export(...args: Parameters<ReturnType<typeof identityAdapter>['export']>) {
    if (fail) throw new Error('offline export failure');
    return identityAdapter('idml').export(...args);
  } };
  let server = await startServer({ config: { experimentalIdml: true }, lifecycleAdapters: { idml: adapter }, translate: async (bytes, options) => {
    calls++; return translateDocument(bytes, { ...options, backendImpl: offlineIdmlBackend, verify: false });
  } });
  try {
    const cookie = await signUp(server), bob = await signUp(server, 'bob@example.com');
    const source = makeIdml();
    const id = json(await upload(server, cookie, source, 'manual.idml')).id;
    assert.equal((await finished(server, cookie, id)).review_state, 'review_required');
    const usage = await getDb().all('SELECT * FROM usage');
    const original = await getDb().get<Job>('SELECT * FROM jobs WHERE id=?', [id]);
    const check = async (text: string) => {
      const response = await server.app.inject({ url: `/api/download/${id}`, headers: { cookie } });
      assert.match(String(response.headers['content-disposition']), /manual_translated_ro.idml/);
      assert.equal(response.headers['content-type'], 'application/vnd.adobe.indesign-idml-package');
      const zip = new AdmZip(response.rawPayload), before = new AdmZip(source);
      assert.match(zip.readAsText('Stories/main.xml'), new RegExp(text));
      assert.match(zip.readAsText('Stories/main.xml'), /Self="story1".*AppliedParagraphStyle="Body".*AppliedCharacterStyle="Bold"/);
      for (const entry of before.getEntries().filter(entry => entry.entryName !== 'Stories/main.xml')) assert.deepEqual(zip.readFile(entry.entryName), before.readFile(entry.entryName));
      assert.equal(hash(await readFile(path.join(server.config.outputDir, original!.input_filename))), hash(source));
      const artifacts = await server.workspace.lifecycle.artifacts((await getDb().get<Job>('SELECT * FROM jobs WHERE id=?', [id]))!);
      const working = artifacts.find(a => a.kind === 'working-source')!;
      assert.equal(hash(await readFile(path.join(server.config.outputDir, working.path))), hash(source));
      assert.equal(json(await server.app.inject({ url: `/api/jobs/${id}`, headers: { cookie } })).review_state, 'review_required');
      assert.equal((await server.app.inject({ url: `/api/download/${id}`, headers: { cookie: bob } })).statusCode, 404);
    };
    await check('Salut lume');
    const checks = json(await server.app.inject({ url: `/api/jobs/${id}/report`, headers: { cookie } }));
    assert.ok(checks.issues.length);
    for (const issue of checks.issues) assert.equal((await server.app.inject({ method: 'POST', url: `/api/jobs/${id}/checks`, headers: { cookie }, payload: { key: issue.key, checked: true } })).statusCode, 200);
    assert.equal(json(await server.app.inject({ url: `/api/jobs/${id}`, headers: { cookie } })).review_state, 'review_required');
    const listing = json(await server.app.inject({ url: `/api/jobs/${id}/paragraphs`, headers: { cookie } }));
    const route = `/api/jobs/${id}/paragraphs/${listing.paragraphs[0].position}`;
    const opened = json(await server.app.inject({ url: route, headers: { cookie } }));
    const edit = { revision: opened.revision, segments: ['Buna lume'] };
    assert.equal((await server.app.inject({ method: 'PUT', url: route, headers: { cookie }, payload: edit })).statusCode, 200);
    await server.workspace.idle(); await check('Buna lume');
    assert.equal((await server.app.inject({ method: 'PUT', url: route, headers: { cookie }, payload: edit })).statusCode, 409);
    const current = json(await server.app.inject({ url: route, headers: { cookie } }));
    fail = true;
    assert.equal((await server.app.inject({ method: 'DELETE', url: `${route}/edit`, headers: { cookie }, payload: { revision: current.revision } })).statusCode, 200);
    await server.workspace.idle();
    assert.equal(json(await server.app.inject({ url: `/api/jobs/${id}`, headers: { cookie } })).stage, 'export_failed');
    await server.close(); fail = false;
    server = Object.assign(await buildServer({ logger: false, config: server.config, translate: async () => { throw new Error('must not translate checkpoint again'); } }), { dir: server.dir });
    await server.app.inject({ method: 'POST', url: `/api/jobs/${id}/retry`, headers: { cookie } });
    await finished(server, cookie, id); await server.workspace.idle();
    await check('Salut lume'); assert.equal(calls, 1);
    assert.deepEqual(await getDb().all('SELECT * FROM usage'), usage);
    const artifacts = json(await server.app.inject({ url: `/api/jobs/${id}/artifacts`, headers: { cookie } }));
    for (const artifact of artifacts.filter((a: { kind: string }) => a.kind === 'primary')) {
      const response = await server.app.inject({ url: artifact.download, headers: { cookie } });
      assert.match(String(response.headers['content-disposition']), new RegExp(`manual_translated_ro_r${artifact.revision}.idml`));
      assert.equal((await server.app.inject({ url: artifact.download, headers: { cookie: bob } })).statusCode, 404);
    }
    assert.equal((await server.app.inject({ method: 'DELETE', url: `/api/jobs/${id}`, headers: { cookie } })).statusCode, 200);
    assert.equal((await server.app.inject({ url: `/api/download/${id}`, headers: { cookie } })).statusCode, 404);
  } finally { await server.close(); }
});

test('copy names sanitize IDML language and retain Office naming', () => {
  assert.equal(downloadName({ original_name: '../manual.idml', to_lang: 'ro/../', format: 'idml' }), '.._manual_translated_ro____.idml');
  assert.equal(downloadName({ original_name: 'manual.docx', to_lang: 'ro', format: 'docx' }), 'manual-ro.docx');
});
