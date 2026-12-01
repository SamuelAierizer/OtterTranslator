import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { getDb } from '../src/server/db.js';
import { json, signUp, startServer, upload, finished } from './support/server.js';
import { makeDocx } from './support/ooxml.js';

test('previews cache both sides, protect ownership, refresh corrections and are deleted with the document', async () => {
  let renders = 0;
  const server = await startServer({ config: { preview: true }, previewRenderer: async (input) => {
    renders++; return Buffer.concat([Buffer.from('%PDF-1.7\n'), await readFile(input)]);
  } });
  try {
    const cookie = await signUp(server);
    const bob = await signUp(server, 'bob@example.com');
    const id = json(await upload(server, cookie, makeDocx())).id;
    await finished(server, cookie, id);
    const request = (method: 'GET' | 'POST' = 'GET') => server.app.inject({ method, url: `/api/jobs/${id}/preview`, headers: { cookie } });
    assert.equal(json(await request()).source, 'none');
    assert.equal(json(await request('POST')).available, true);
    await server.previews.idle();
    const ready = json(await request());
    assert.equal(ready.source, 'ready'); assert.equal(ready.result, 'ready'); assert.equal(renders, 2);
    const source = await server.app.inject({ url: `/api/jobs/${id}/preview/source.pdf`, headers: { cookie } });
    assert.equal(source.headers['content-type'], 'application/pdf');
    assert.equal(source.headers['cache-control'], 'private, no-store');
    assert.equal(source.rawPayload.subarray(0, 5).toString(), '%PDF-');
    for (const route of ['preview', 'preview/source.pdf', 'preview/result.pdf']) {
      assert.equal((await server.app.inject({ url: `/api/jobs/${id}/${route}`, headers: { cookie: bob } })).statusCode, 404);
      assert.equal((await server.app.inject({ url: `/api/jobs/${id}/${route}` })).statusCode, 401);
    }
    await request('POST'); await server.previews.idle(); assert.equal(renders, 2);
    const url = `/api/jobs/${id}/paragraphs/1`;
    const opened = json(await server.app.inject({ url, headers: { cookie } }));
    await server.app.inject({ method: 'PUT', url, headers: { cookie }, payload: { segments: [opened.segments[0].source.replace('Hello', 'Greetings')] } });
    await server.workspace.idle();
    assert.equal(json(await request()).updating, true);
    await server.previews.idle();
    assert.ok(json(await request()).version > ready.version);
    assert.equal(renders, 3, 'only the changed result is rendered again');
    await server.app.inject({ method: 'DELETE', url: `/api/jobs/${id}`, headers: { cookie } });
    assert.equal((await readdir(server.config.outputDir)).filter((file) => file.startsWith(id)).length, 0);
  } finally { await server.close(); }
});

test('converter failure leaves translation usable and an explicit request retries preview', async () => {
  let fail = true;
  const server = await startServer({ config: { preview: true }, previewRenderer: async () => {
    if (fail) throw new Error('converter failed'); return Buffer.from('%PDF-1.7\n');
  } });
  try {
    const cookie = await signUp(server);
    const id = json(await upload(server, cookie, makeDocx())).id;
    await finished(server, cookie, id);
    const request = (method: 'GET' | 'POST') => server.app.inject({ method, url: `/api/jobs/${id}/preview`, headers: { cookie } });
    await request('POST'); await server.previews.idle();
    assert.equal(json(await request('GET')).result, 'failed');
    assert.equal((await server.app.inject({ url: `/api/download/${id}`, headers: { cookie } })).statusCode, 200);
    fail = false; await request('POST'); await server.previews.idle();
    assert.equal(json(await request('GET')).result, 'ready');
  } finally { await server.close(); }
});

test('a document deleted while conversion is running cannot leave a preview behind', async () => {
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => { release = resolve; });
  let started!: () => void;
  const running = new Promise<void>((resolve) => { started = resolve; });
  const server = await startServer({ config: { preview: true }, previewRenderer: async () => {
    started(); await barrier; return Buffer.from('%PDF-1.7\n');
  } });
  try {
    const cookie = await signUp(server);
    const id = json(await upload(server, cookie, makeDocx())).id;
    await finished(server, cookie, id);
    await server.app.inject({ method: 'POST', url: `/api/jobs/${id}/preview`, headers: { cookie } });
    await running;
    await server.app.inject({ method: 'DELETE', url: `/api/jobs/${id}`, headers: { cookie } });
    release(); await server.previews.idle();
    assert.equal((await readdir(server.config.outputDir)).filter((file) => file.startsWith(id)).length, 0);
    assert.equal(await getDb().get('SELECT id FROM jobs WHERE id=?', [id]), undefined);
  } finally { release(); await server.close(); }
});

test('a correction during the first render is retried by polling without another POST', async () => {
  let release!: () => void;
  let started!: () => void;
  const barrier = new Promise<void>((resolve) => { release = resolve; });
  const running = new Promise<void>((resolve) => { started = resolve; });
  let results = 0;
  const server = await startServer({ config: { preview: true }, previewRenderer: async (input) => {
    if (!input.includes('-input') && ++results === 1) { started(); await barrier; }
    return Buffer.from('%PDF-1.7\n');
  } });
  try {
    const cookie = await signUp(server);
    const id = json(await upload(server, cookie, makeDocx())).id;
    await finished(server, cookie, id);
    const request = (method: 'GET' | 'POST') => server.app.inject({ method, url: `/api/jobs/${id}/preview`, headers: { cookie } });
    await request('POST'); await running;
    const url = `/api/jobs/${id}/paragraphs/1`;
    const opened = json(await server.app.inject({ url, headers: { cookie } }));
    await server.app.inject({ method: 'PUT', url, headers: { cookie }, payload: { segments: [opened.segments[0].source.replace('Hello', 'Changed during conversion')] } });
    await server.workspace.idle();
    release(); await server.previews.idle();
    assert.equal(json(await request('GET')).result, 'rendering');
    await server.previews.idle();
    assert.equal(json(await request('GET')).result, 'ready');
    assert.equal(results, 2);
  } finally { release(); await server.close(); }
});
