import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTable } from '../src/server/knowledge.js';
import { json, signUp, startServer } from './support/server.js';

const call = (server: any, method: string, url: string, cookie: string, payload?: unknown) => server.app.inject({ method, url, payload, headers: { cookie } });

test('a table is read with commas, semicolons or tabs, with or without a header', () => {
  assert.deepEqual(parseTable('grant;subvenție\nboard;consiliu;tablă|masă;the group'), [
    { source: 'grant', target: 'subvenție', wrong: [], note: '' },
    { source: 'board', target: 'consiliu', wrong: ['tablă', 'masă'], note: 'the group' },
  ]);
  assert.equal(parseTable('source,target\n"a, b",c\n,\nx\ty').length, 1);
  assert.deepEqual(parseTable('﻿source\ttarget\nfund\tfond'), [{ source: 'fund', target: 'fond', wrong: [], note: '' }]);
  assert.deepEqual(parseTable(''), []);
});

test('word lists hold terms, can be imported and exported, and belong to one person', async () => {
  const server = await startServer();
  try {
    const ana = await signUp(server, 'ana@example.com');
    const bob = await signUp(server, 'bob@example.com');
    const made = await call(server, 'POST', '/api/glossaries', ana, { name: 'Charity', from: 'hu', to: 'ro' });
    assert.equal(made.statusCode, 201);
    const id = json(made).id;
    assert.equal((await call(server, 'POST', '/api/glossaries', ana, { name: '', from: 'hu', to: 'ro' })).statusCode, 400);
    assert.equal((await call(server, 'POST', '/api/glossaries', ana, { name: 'Same', from: 'hu', to: 'hu' })).statusCode, 400);
    assert.equal((await call(server, 'POST', `/api/glossaries/${id}/terms`, ana, { source: 'alapítvány', target: 'fundație', wrong: ['fundatie'] })).statusCode, 201);
    // The same word again replaces the earlier one.
    await call(server, 'POST', `/api/glossaries/${id}/terms`, ana, { source: 'Alapítvány', target: 'fundație sau asociație' });
    const imported = json(await call(server, 'POST', `/api/glossaries/${id}/import`, ana, { table: 'source;target\nadomány;donație\nelnök;președinte\n;\n' }));
    assert.deepEqual(imported, { added: 2, skipped: 0 });
    const terms = json(await call(server, 'GET', `/api/glossaries/${id}/terms`, ana));
    assert.deepEqual(terms.map((term: any) => term.source), ['adomány', 'Alapítvány', 'elnök']);
    assert.equal(json(await call(server, 'GET', '/api/glossaries', ana))[0].terms, 3);
    const exported = await call(server, 'GET', `/api/glossaries/${id}/export`, ana);
    assert.match(exported.body, /^source,target,wrong,note\n/);
    assert.match(exported.body, /adomány,donație/);
    for (const [method, url] of [['GET', `/api/glossaries/${id}/terms`], ['DELETE', `/api/glossaries/${id}`], ['DELETE', `/api/terms/${terms[0].id}`], ['GET', `/api/glossaries/${id}/export`]]) {
      assert.equal((await call(server, method, url, bob)).statusCode, 404, `${method} ${url}`);
    }
    assert.deepEqual(json(await call(server, 'GET', '/api/glossaries', bob)), []);
    assert.equal((await call(server, 'DELETE', `/api/terms/${terms[0].id}`, ana)).statusCode, 200);
    assert.equal((await call(server, 'DELETE', `/api/glossaries/${id}`, ana)).statusCode, 200);
    assert.deepEqual(json(await call(server, 'GET', '/api/glossaries', ana)), []);
  } finally { await server.close(); }
});

const TMX = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE tmx SYSTEM "tmx14.dtd">
<tmx version="1.4"><header srclang="hu-HU" datatype="plaintext" segtype="phrase" adminlang="en" creationtool="x" creationtoolversion="1" o-tmf="x"/>
<body>
  <tu><note>church body</note><tuv xml:lang="hu-HU"><seg>egyházközség</seg></tuv><tuv xml:lang="ro-RO"><seg>parohia</seg></tuv></tu>
  <tu><tuv xml:lang="ro"><seg>curatorul</seg></tuv><tuv lang="HU"><seg><bpt i="1">&lt;b&gt;</bpt>gondnok<ept i="1">&lt;/b&gt;</ept></seg></tuv></tu>
  <tu><tuv xml:lang="de"><seg>Kirche</seg></tuv><tuv xml:lang="ro"><seg>biserica</seg></tuv></tu>
</body></tmx>`;

test('a TMX file is read in the languages of the list, without inline codes', async () => {
  const { parseTmx, isTmx } = await import('../src/server/word-tables.js');
  assert.ok(isTmx(TMX));
  assert.deepEqual(parseTmx(TMX, 'hu', 'ro'), [
    { source: 'egyházközség', target: 'parohia', wrong: [], note: 'church body' },
    { source: 'gondnok', target: 'curatorul', wrong: [], note: '' },
  ]);
  assert.throws(() => parseTmx(TMX, 'fr', 'ro'), /no entries in both fr and ro/);
  assert.throws(() => parseTmx('<!DOCTYPE tmx [<!ENTITY a "x">]><tmx/>', 'hu', 'ro'), /entities/);
});

test('the first sheet of an Excel workbook is read as a table', async () => {
  const AdmZip = (await import('adm-zip')).default;
  const { parseWorkbook } = await import('../src/server/word-tables.js');
  const zip = new AdmZip();
  zip.addFile('xl/workbook.xml', Buffer.from('<workbook xmlns:r="r"><sheets><sheet name="Words" sheetId="1" r:id="rId1"/></sheets></workbook>'));
  zip.addFile('xl/_rels/workbook.xml.rels', Buffer.from('<Relationships><Relationship Id="rId1" Target="worksheets/words.xml"/></Relationships>'));
  zip.addFile('xl/sharedStrings.xml', Buffer.from('<sst><si><t>source</t></si><si><t>target</t></si><si><r><t>éves </t></r><r><t>jelentés</t></r></si><si><t>raport anual</t></si></sst>'));
  zip.addFile('xl/worksheets/words.xml', Buffer.from('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" t="s"><v>3</v></c></row><row r="3"><c r="B3" t="inlineStr"><is><t>only a target</t></is></c></row><row r="4"><c r="A4" t="inlineStr"><is><t>2026</t></is></c><c r="B4"><v>2026</v></c></row></sheetData></worksheet>'));
  assert.deepEqual(parseWorkbook(zip.toBuffer()), [
    { source: 'éves jelentés', target: 'raport anual', wrong: [], note: '' },
    { source: '2026', target: '2026', wrong: [], note: '' },
  ]);
  assert.throws(() => parseWorkbook(Buffer.from('not a zip')), /Excel workbook/);
});

test('TMX and Excel word lists import through the API', async () => {
  const server = await startServer();
  try {
    const ana = await signUp(server);
    const id = json(await call(server, 'POST', '/api/glossaries', ana, { name: 'Church', from: 'hu', to: 'ro' })).id;
    assert.deepEqual(json(await call(server, 'POST', `/api/glossaries/${id}/import`, ana, { table: TMX })), { added: 2, skipped: 0 });
    const AdmZip = (await import('adm-zip')).default;
    const zip = new AdmZip();
    zip.addFile('xl/workbook.xml', Buffer.from('<workbook><sheets><sheet name="A"/></sheets></workbook>'));
    zip.addFile('xl/worksheets/sheet1.xml', Buffer.from('<worksheet><sheetData><row><c t="inlineStr"><is><t>elnök</t></is></c><c t="inlineStr"><is><t>președinte</t></is></c></row></sheetData></worksheet>'));
    assert.deepEqual(json(await call(server, 'POST', `/api/glossaries/${id}/import`, ana, { workbook: zip.toBuffer().toString('base64') })), { added: 1, skipped: 0 });
    const broken = await call(server, 'POST', `/api/glossaries/${id}/import`, ana, { workbook: Buffer.from('nope').toString('base64') });
    assert.equal(broken.statusCode, 400);
    assert.match(json(broken).error, /Excel workbook/);
    assert.equal(json(await call(server, 'GET', `/api/glossaries/${id}/terms`, ana)).length, 3);
  } finally { await server.close(); }
});
