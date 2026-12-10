import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import AdmZip from 'adm-zip';
import { getDb } from '../src/server/db.js';
import { purgeExpiredOutputs } from '../src/server/index.js';
import { finished, json, signUp, startServer, upload } from './support/server.js';
import { makeDocx, makePptx, makeXlsx } from './support/ooxml.js';

const FILES = [
  ['docx', makeDocx, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'word/document.xml'],
  ['pptx', makePptx, 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'ppt/slides/slide1.xml'],
  ['xlsx', makeXlsx, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xl/sharedStrings.xml'],
] as const;

test('each kind of file goes through upload, translation and download', async () => {
  const server = await startServer();
  try {
    const cookie = await signUp(server);
    for (const [format, make, mime, part] of FILES) {
      const response = await upload(server, cookie, make(), `My report.${format}`);
      assert.equal(response.statusCode, 202, response.body);
      const id = json(response).id;
      const job = await finished(server, cookie, id);
      assert.equal(job.status, 'done');
      assert.equal(job.format, format);
      assert.equal(job.original_name, `My report.${format}`);
      const download = await server.app.inject({ url: `/api/download/${id}`, headers: { cookie } });
      assert.equal(download.statusCode, 200);
      assert.equal(download.headers['content-type'], mime);
      assert.match(String(download.headers['content-disposition']), new RegExp(`My%20report-ro\\.${format}`));
      assert.ok(new AdmZip(download.rawPayload).getEntry(part));
    }
    const list = json(await server.app.inject({ url: '/api/jobs', headers: { cookie } }));
    assert.equal(list.length, 3);
  } finally { await server.close(); }
});

test('files are refused by what they are, with a message a person can act on', async () => {
  const server = await startServer();
  try {
    const cookie = await signUp(server);
    const refused = async (buffer: Buffer, name: string) => { const r = await upload(server, cookie, buffer, name); assert.equal(r.statusCode, 400, r.body); return json(r).error as string; };
    assert.match(await refused(Buffer.from('hello'), 'notes.txt'), /Word \(\.docx\), PowerPoint \(\.pptx\) or Excel \(\.xlsx\)/);
    assert.match(await refused(Buffer.from('PK\x03\x04garbage'), 'a.docx'), /cannot be read as a Word document/);
    assert.match(await refused(makePptx(), 'deck.docx'), /PowerPoint presentation with the wrong ending/);
    assert.match(await refused(Buffer.from('not a zip'), 'a.xlsx'), /not a Excel workbook|not a/);
    const response = await upload(server, cookie, makeDocx(), 'a.docx', { from: 'en', to: 'en' });
    assert.equal(response.statusCode, 400);
    assert.match(json(response).error, /different source and target/);
    assert.equal((await readdir(server.config.outputDir)).filter((f) => f.includes('tmp') || f.includes('input')).length, 0);
  } finally { await server.close(); }
});

test('what is over the size limit is refused, whatever its content, and leaves nothing behind', async () => {
  const server = await startServer({ config: { maxUploadBytes: 4096 } });
  try {
    const cookie = await signUp(server);
    const response = await upload(server, cookie, Buffer.alloc(20_000, 1), 'big.docx');
    assert.equal(response.statusCode, 413);
    assert.match(json(response).error, /larger than/);
    assert.deepEqual(await readdir(server.config.outputDir), []);
  } finally { await server.close(); }
});

test('uploading needs a session, and documents belong to the person who uploaded them', async () => {
  const server = await startServer();
  try {
    assert.equal((await upload(server, '', makeDocx())).statusCode, 401);
    const ana = await signUp(server, 'ana@example.com');
    const bob = await signUp(server, 'bob@example.com');
    const id = json(await upload(server, ana, makeDocx())).id;
    await finished(server, ana, id);
    for (const url of [`/api/jobs/${id}`, `/api/download/${id}`, `/api/jobs/${id}/paragraphs`, `/api/jobs/${id}/report`]) {
      assert.equal((await server.app.inject({ url, headers: { cookie: bob } })).statusCode, 404, url);
    }
    assert.equal((await server.app.inject({ method: 'DELETE', url: `/api/jobs/${id}`, headers: { cookie: bob } })).statusCode, 404);
    assert.deepEqual(json(await server.app.inject({ url: '/api/jobs', headers: { cookie: bob } })), []);
  } finally { await server.close(); }
});

test('limits of uploads are explained, and deleting a document frees a place', async () => {
  const server = await startServer({ worker: false, config: { activeJobsPerUser: 1 } });
  try {
    const cookie = await signUp(server);
    const first = await upload(server, cookie, makeDocx());
    assert.equal(first.statusCode, 202);
    const second = await upload(server, cookie, makeDocx());
    assert.equal(second.statusCode, 429);
    assert.match(json(second).error, /1 documents at a time/);
    await getDb().run("UPDATE jobs SET status='done'");
    assert.equal((await server.app.inject({ method: 'DELETE', url: `/api/jobs/${json(first).id}`, headers: { cookie } })).statusCode, 200);
    assert.equal((await upload(server, cookie, makeDocx())).statusCode, 202);
  } finally { await server.close(); }
});

test('documents stay for seven days and are removed with all their files afterwards', async () => {
  const server = await startServer();
  try {
    const cookie = await signUp(server);
    const id = json(await upload(server, cookie, makeDocx())).id;
    const job = await finished(server, cookie, id);
    const days = (Date.parse(job.expires_at) - Date.parse(job.created_at)) / 86_400_000;
    assert.ok(Math.abs(days - 7) < 0.01, `expires after ${days} days`);
    assert.ok((await readdir(server.config.outputDir)).some((file) => file.startsWith(id)));
    await getDb().run('UPDATE jobs SET expires_at=? WHERE id=?', [new Date(Date.now() - 1000).toISOString(), id]);
    assert.equal(await purgeExpiredOutputs(server.config.outputDir), 1);
    assert.deepEqual((await readdir(server.config.outputDir)).filter((file) => file.startsWith(id)), []);
    assert.equal((await server.app.inject({ url: `/api/jobs/${id}`, headers: { cookie } })).statusCode, 404);
  } finally { await server.close(); }
});

test('paragraphs follow the translation by revision and list what can be corrected', async () => {
  const server = await startServer();
  try {
    const cookie = await signUp(server);
    const id = json(await upload(server, cookie, makeDocx())).id;
    await finished(server, cookie, id);
    const news = json(await server.app.inject({ url: `/api/jobs/${id}/paragraphs?since=0`, headers: { cookie } }));
    assert.equal(news.total, 3);
    assert.equal(news.translated, 3);
    assert.equal(news.paragraphs[1].source, 'Hello big world today.');
    assert.equal(news.paragraphs[1].editable, true);
    const nothing = json(await server.app.inject({ url: `/api/jobs/${id}/paragraphs?since=${news.rev}`, headers: { cookie } }));
    assert.deepEqual(nothing.paragraphs, []);
  } finally { await server.close(); }
});

test('a correction is written into the file and can be taken back', async () => {
  const server = await startServer();
  try {
    const cookie = await signUp(server);
    const id = json(await upload(server, cookie, makeDocx())).id;
    await finished(server, cookie, id);
    const url = `/api/jobs/${id}/paragraphs/1`;
    const opened = json(await server.app.inject({ url, headers: { cookie } }));
    assert.equal(opened.segments.length, 1);
    const text = (id: string) => server.app.inject({ url: `/api/download/${id}`, headers: { cookie } }).then((r) => new AdmZip(r.rawPayload).readAsText('word/document.xml'));
    const broken = await server.app.inject({ method: 'PUT', url, headers: { cookie }, payload: { segments: ['[f9]nonsense'] } });
    assert.equal(broken.statusCode, 422);
    const saved = await server.app.inject({ method: 'PUT', url, headers: { cookie }, payload: { segments: [opened.segments[0].source.replace('Hello', 'Greetings')] } });
    assert.equal(saved.statusCode, 200, saved.body);
    assert.equal(json(saved).paragraph.state, 'edited');
    await server.workspace.idle();
    assert.match(await text(id), /Greetings/);
    assert.equal(json(await server.app.inject({ url: `/api/jobs/${id}`, headers: { cookie } })).corrections, 1);
    const undone = await server.app.inject({ method: 'DELETE', url: `${url}/edit`, headers: { cookie } });
    assert.equal(undone.statusCode, 200, undone.body);
    await server.workspace.idle();
    assert.doesNotMatch(await text(id), /Greetings/);
  } finally { await server.close(); }
});

test('a remembered correction is used in the next document and can be forgotten', async () => {
  const server = await startServer();
  try {
    const cookie = await signUp(server);
    const first = json(await upload(server, cookie, makeDocx())).id;
    await finished(server, cookie, first);
    const url = `/api/jobs/${first}/paragraphs/1`;
    const opened = json(await server.app.inject({ url, headers: { cookie } }));
    const corrected = opened.segments[0].source.replace('Hello', 'Greetings');
    const plainSave = await server.app.inject({ method: 'PUT', url, headers: { cookie }, payload: { segments: [corrected] } });
    assert.equal(plainSave.statusCode, 200, plainSave.body);
    assert.deepEqual(json(await server.app.inject({ url: '/api/remembered', headers: { cookie } })), [], 'nothing is kept unless asked');
    await server.workspace.idle();
    const remembered = await server.app.inject({ method: 'PUT', url, headers: { cookie }, payload: { segments: [corrected + ' '], remember: true } });
    assert.equal(remembered.statusCode, 200, remembered.body);
    await server.workspace.idle();
    const kept = json(await server.app.inject({ url: '/api/remembered', headers: { cookie } }));
    assert.equal(kept.length, 1);
    assert.match(kept[0].target, /Greetings/);

    const second = json(await upload(server, cookie, makeDocx())).id;
    await finished(server, cookie, second);
    assert.match(json(await server.app.inject({ url: `/api/jobs/${second}/paragraphs/1`, headers: { cookie } })).segments[0].target, /Greetings/);
    const other = await signUp(server, 'bo@example.com');
    assert.deepEqual(json(await server.app.inject({ url: '/api/remembered', headers: { cookie: other } })), [], 'kept per person');
    assert.equal((await server.app.inject({ method: 'DELETE', url: `/api/remembered/${kept[0].id}`, headers: { cookie: other } })).statusCode, 404);

    assert.equal((await server.app.inject({ method: 'DELETE', url: `${url}/edit`, headers: { cookie } })).statusCode, 200);
    assert.deepEqual(json(await server.app.inject({ url: '/api/remembered', headers: { cookie } })), [], 'undo forgets it');
    await server.workspace.idle();
  } finally { await server.close(); }
});

test('public users without a key or company access cannot submit translations', async () => {
  const server = await startServer({ config: { demo: false } });
  try {
    const cookie = await signUp(server);
    const response = await upload(server, cookie, makeDocx());
    assert.equal(response.statusCode, 403);
    assert.match(json(response).error, /Add your own translation key/);
    assert.deepEqual(json(await server.app.inject({ url: '/api/jobs', headers: { cookie } })), []);
  } finally { await server.close(); }
});

test('places to check are listed with a key and can be marked as checked', async () => {
  const server = await startServer();
  try {
    const cookie = await signUp(server);
    const id = json(await upload(server, cookie, makeDocx())).id;
    await finished(server, cookie, id);
    assert.deepEqual(json(await server.app.inject({ url: `/api/jobs/${id}/report`, headers: { cookie } })).issues, []);
    // A correction with a number that the original does not have is something to look at.
    const opened = json(await server.app.inject({ url: `/api/jobs/${id}/paragraphs/1`, headers: { cookie } }));
    const saved = await server.app.inject({ method: 'PUT', url: `/api/jobs/${id}/paragraphs/1`, headers: { cookie }, payload: { segments: [opened.segments[0].source.replace('today', '2024')] } });
    assert.equal(saved.statusCode, 200, saved.body);
    await server.workspace.idle();
    const { issues } = json(await server.app.inject({ url: `/api/jobs/${id}/report`, headers: { cookie } }));
    assert.equal(issues.length, 1);
    assert.equal(issues[0].code, 'numbers-changed');
    assert.equal(issues[0].checked, false);
    assert.equal(json(await server.app.inject({ url: `/api/jobs/${id}`, headers: { cookie } })).issues, 1);
    await server.app.inject({ method: 'POST', url: `/api/jobs/${id}/checks`, headers: { cookie }, payload: { key: issues[0].key, checked: true } });
    assert.equal(json(await server.app.inject({ url: `/api/jobs/${id}`, headers: { cookie } })).issues, 0);
    assert.equal(json(await server.app.inject({ url: `/api/jobs/${id}/report`, headers: { cookie } })).issues[0].checked, true);
  } finally { await server.close(); }
});

test('usage counts documents and characters without keeping any text, and outlives the documents', async () => {
  const server = await startServer();
  try {
    const cookie = await signUp(server);
    const empty = json(await server.app.inject({ url: '/api/usage', headers: { cookie } }));
    assert.equal(empty.documents, 0);
    assert.equal(empty.budget, null, 'a demo has no budget to show');
    const id = json(await upload(server, cookie, makeDocx())).id;
    await finished(server, cookie, id);
    await server.app.inject({ method: 'DELETE', url: `/api/jobs/${id}`, headers: { cookie } });
    const usage = json(await server.app.inject({ url: '/api/usage', headers: { cookie } }));
    assert.equal(usage.documents, 1);
    assert.deepEqual(usage.languages.map((entry: any) => [entry.from, entry.to]), [['en', 'ro']]);
    assert.equal(usage.today.limit, 10);
    assert.doesNotMatch(JSON.stringify(usage), /Annual|Hello/);
  } finally { await server.close(); }
});
