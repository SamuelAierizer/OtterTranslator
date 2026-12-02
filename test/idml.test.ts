import { test } from 'node:test';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import { openDocument, knownFormat } from '../src/engine/formats/index.js';
import { IdmlPackage, IDML_MIME } from '../src/engine/formats/idml/package.js';
import { validateUpload } from '../src/server/guards.js';
import { preparePreview } from '../src/engine/formats/preview.js';

function fixture(story = '<Story Self="u1"><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/Body"><CharacterStyleRange AppliedCharacterStyle="CharacterStyle/Bold"><Content>Hello world</Content><Br/><Content>Second line</Content></CharacterStyleRange></ParagraphStyleRange></Story>'): Buffer {
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from(IDML_MIME));
  zip.addFile('designmap.xml', Buffer.from('<Document xmlns:idPkg="http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging" DOMVersion="12.0"><idPkg:Story src="Stories/Story_u1.xml"/></Document>'));
  zip.addFile('Stories/Story_u1.xml', Buffer.from(story));
  zip.addFile('Resources/Styles.xml', Buffer.from('<Styles><ParagraphStyle Self="ParagraphStyle/Body"/></Styles>'));
  zip.addFile('Links/image.bin', Buffer.from([1, 2, 3, 4]));
  return zip.toBuffer();
}

test('IDML is detected independently of Office content types', () => {
  const input = fixture();
  assert.equal(knownFormat(input)?.id, 'idml');
  assert.equal(validateUpload(input, 'manual.idml', true).id, 'idml');
  assert.throws(() => validateUpload(input, 'manual.docx'), /wrong ending/);
  assert.throws(() => preparePreview(input), /unavailable/);
});

test('IDML identity output is byte-identical and exposes stable text units', () => {
  const input = fixture();
  const document = openDocument(input);
  assert.equal(document.units.length, 1);
  for (const unit of document.units) assert.equal(unit.write(unit.segments), true);
  assert.deepEqual(document.toBuffer(), input);
  assert.deepEqual(document.units.map((unit) => unit.blockId), openDocument(input).units.map((unit) => unit.blockId));
});

test('IDML changes text while retaining styles, breaks and binary assets', () => {
  const input = fixture();
  const document = openDocument(input);
  assert.equal(document.units[0].write(['Salut & bun venit[br/]Deuxième ligne']), true);
  const result = document.toBuffer();
  const zip = new AdmZip(result);
  assert.match(zip.readAsText('Stories/Story_u1.xml'), /Salut &amp; bun venit/);
  assert.match(zip.readAsText('Stories/Story_u1.xml'), /AppliedCharacterStyle="CharacterStyle\/Bold"/);
  assert.match(zip.readAsText('Stories/Story_u1.xml'), /<Br\/>/);
  assert.deepEqual(zip.readFile('Links/image.bin'), new AdmZip(input).readFile('Links/image.bin'));
  assert.deepEqual(zip.readFile('Resources/Styles.xml'), new AdmZip(input).readFile('Resources/Styles.xml'));
  assert.equal(openDocument(result).units[0].read(openDocument(result).units[0].segments), 'Salut & bun venit\nDeuxième ligne');
});

test('IDML rejects external entities, missing references and traversal entries', () => {
  assert.throws(() => new IdmlPackage(fixture('<!DOCTYPE Story [<!ENTITY x SYSTEM "file:///etc/passwd">]><Story><Content>&x;</Content></Story>')));
  const missing = new AdmZip(fixture());
  missing.deleteFile('Stories/Story_u1.xml');
  assert.throws(() => new IdmlPackage(missing.toBuffer()));
  const unsafe = new AdmZip(fixture());
  unsafe.addFile('bad/../payload', Buffer.from('unsafe'));
  // adm-zip may normalize paths on insertion; malicious references are rejected regardless.
  unsafe.updateFile('designmap.xml', Buffer.from('<Document><Story src="../payload"/></Document>'));
  assert.throws(() => new IdmlPackage(unsafe.toBuffer()));
});

test('IDML enforces archive limits and reports layout review', () => {
  assert.throws(() => new IdmlPackage(fixture(), { maxEntries: 1, maxPartBytes: 1024, maxRatio: 500, maxUncompressedBytes: 2048 }));
  const document = openDocument(fixture());
  const issues = document.startWriting({ from: 'en', to: 'ro', wantsRemedy: () => false }).finish();
  assert.ok(issues.some((issue) => issue.code === 'may-overflow'));
});

test('mixed-style words reach the provider together and correction/undo rebuild from source', async () => {
  const { translateDocument, rebuildDocument } = await import('../src/engine/index.js');
  const input = fixture('<Story Self="u1" Locked="true"><ParagraphStyleRange><CharacterStyleRange AppliedCharacterStyle="A"><Content>trans</Content></CharacterStyleRange><CharacterStyleRange AppliedCharacterStyle="B"><Content>lation is useful</Content></CharacterStyleRange></ParagraphStyleRange></Story>');
  const updates = new Map<number, import('../src/engine/types.js').ParagraphUpdate>();
  const requests: string[] = [];
  const output = await translateDocument(input, { from: 'en', to: 'ro', verify: false, backendImpl: {
    name: 'test', deterministic: true,
    async translateBatch(texts) { requests.push(...texts); return texts.map(text => text.replace('trans', 'tradu').replace('lation is useful', 'cerea este utilă')); },
  }, onParagraphs: items => { for (const item of items) updates.set(item.position, item); } });
  assert.equal(requests.length, 1);
  assert.match(requests[0], /trans\[\/f1\]lation is useful/);
  const xml = new AdmZip(output).readAsText('Stories/Story_u1.xml');
  assert.match(xml, /Locked="true"/);
  assert.match(xml, /AppliedCharacterStyle="A"><Content>tradu/);
  assert.match(xml, /AppliedCharacterStyle="B"><Content>cerea este utilă/);
  const machine = [...updates.values()];
  const edited = machine.map(item => ({ ...item, state: 'edited' as const, segments: item.segments.map(segment => ({ ...segment, target: segment.target!.replace('utilă', 'bună') })) }));
  const corrected = await rebuildDocument(input, { from: 'en', to: 'ro', paragraphs: edited });
  assert.match(new AdmZip(corrected).readAsText('Stories/Story_u1.xml'), /bună/);
  const undone = await rebuildDocument(input, { from: 'en', to: 'ro', paragraphs: machine });
  assert.equal(new AdmZip(undone).readAsText('Stories/Story_u1.xml'), xml);
  assert.notEqual(openDocument(fixture()).units[0].blockId, openDocument(input).units[0].blockId);
});

test('nested table and note paragraphs survive parent reconstruction without duplicate units', () => {
  const input = fixture('<Story><ParagraphStyleRange><CharacterStyleRange><Content>Outer paragraph</Content><Table><Cell><ParagraphStyleRange><CharacterStyleRange><Content>Cell text</Content></CharacterStyleRange></ParagraphStyleRange></Cell></Table><Note><ParagraphStyleRange><CharacterStyleRange><Content>Note text</Content></CharacterStyleRange></ParagraphStyleRange></Note><Mystery><Content>Unsupported text</Content></Mystery></CharacterStyleRange></ParagraphStyleRange></Story>');
  const document = openDocument(input);
  assert.equal(document.units.length, 3);
  for (const unit of [...document.units].reverse()) assert.equal(unit.write(unit.segments.map(text => text.replace('text', 'words').replace('Outer', 'Changed'))), true);
  const xml = new AdmZip(document.toBuffer()).readAsText('Stories/Story_u1.xml');
  assert.match(xml, /Cell words/);
  assert.match(xml, /Note words/);
  assert.match(xml, /Changed paragraph/);
  assert.match(xml, /<Mystery><Content>Unsupported text/);
  const issues = document.startWriting({ from: 'en', to: 'ro', wantsRemedy: () => false }).finish();
  assert.ok(issues.some(issue => issue.code === 'skipped-text' && issue.source === 'Unsupported text' && issue.blockId.includes(':paragraph:')));
});

test('literals, links, breaks, tabs and inline objects survive translation; unsafe markers retain source', () => {
  const input = fixture('<Story><ParagraphStyleRange><CharacterStyleRange AppliedCharacterStyle="Body"><Content> Hello [f1] world\t</Content><HyperlinkTextSource Self="link"><Content>Linked words</Content></HyperlinkTextSource><Br/><Rectangle Self="art"/><Content>Last words </Content></CharacterStyleRange></ParagraphStyleRange></Story>');
  const document = openDocument(input);
  const unit = document.units[0];
  assert.equal(unit.write(unit.segments.map(text => text.replace('world', 'earth').replace('words', 'terms'))), true);
  const result = document.toBuffer();
  const xml = new AdmZip(result).readAsText('Stories/Story_u1.xml');
  assert.equal(openDocument(result).units[0].read(openDocument(result).units[0].segments).startsWith(' Hello [f1] earth\t'), true);
  assert.match(xml, /<HyperlinkTextSource Self="link">/);
  assert.match(xml, /<Rectangle Self="art"\/>/);
  assert.match(xml, /<Br\/>/);
  const untouched = openDocument(input);
  assert.equal(untouched.units[0].write(untouched.units[0].segments.map(text => text.replace(/\[o\d+\/\]/g, ''))), false);
  assert.deepEqual(untouched.toBuffer(), input);
  assert.ok(untouched.startWriting({ from: 'en', to: 'ro', wantsRemedy: () => false }).finish().some(issue => issue.detail.includes('markers')));
});

test('changed output has a first, uncompressed mimetype entry', () => {
  const document = openDocument(fixture());
  assert.ok(document.units[0].write(document.units[0].segments.map(text => text.replace('Hello', 'Salut'))));
  const output = document.toBuffer();
  assert.equal(output.readUInt16LE(8), 0);
  assert.equal(output.subarray(30, 30 + output.readUInt16LE(26)).toString(), 'mimetype');
  assert.equal(new AdmZip(output).getEntries()[0].entryName, 'mimetype');
});

test('IDML capability is disabled by default and opt-in does not affect Office', async () => {
  const { availableFormats } = await import('../src/engine/formats/index.js');
  assert.deepEqual(availableFormats(false).map(format => format.id), ['docx', 'pptx', 'xlsx']);
  assert.ok(availableFormats(true).find(format => format.id === 'idml')?.experimental);
  assert.throws(() => validateUpload(fixture(), 'manual.idml', false), /disabled/);
});

test('raw duplicate and traversal entry names, malformed XML and expansion limits are rejected', () => {
  const duplicate = new AdmZip(fixture());
  duplicate.addFile('Other/image.bin', Buffer.from('duplicate'));
  const replaceNames = (buffer: Buffer, from: string, to: string): Buffer => {
    assert.equal(from.length, to.length);
    return Buffer.from(buffer.toString('latin1').split(from).join(to), 'latin1');
  };
  assert.throws(() => new IdmlPackage(replaceNames(duplicate.toBuffer(), 'Other/image.bin', 'Links/image.bin')));
  assert.throws(() => new IdmlPackage(replaceNames(fixture(), 'Links/image.bin', '../xx/image.bin')));
  assert.throws(() => new IdmlPackage(fixture('<Story><Content>broken</Story>')));
  const limits = { maxEntries: 100, maxPartBytes: 10000, maxRatio: 500, maxUncompressedBytes: 10000 };
  assert.throws(() => new IdmlPackage(fixture(), { ...limits, maxUncompressedBytes: 50 }));
  assert.throws(() => new IdmlPackage(fixture(), { ...limits, maxPartBytes: 20 }));
  assert.throws(() => new IdmlPackage(fixture(), { ...limits, maxRatio: 1 }));
});

test('server advertises experimental capability and IDML correction/undo refresh downloads', async () => {
  const { startServer, signUp, json, upload, finished } = await import('./support/server.js');
  const disabled = await startServer({ config: { experimentalIdml: false } });
  try {
    const cookie = await signUp(disabled);
    assert.deepEqual(json(await disabled.app.inject('/api/session')).formats.map((format: { id: string }) => format.id), ['docx', 'pptx', 'xlsx']);
    assert.equal((await upload(disabled, cookie, fixture(), 'manual.idml')).statusCode, 400);
  } finally { await disabled.close(); }
  const server = await startServer({ config: { experimentalIdml: true } });
  try {
    const cookie = await signUp(server);
    assert.equal(json(await server.app.inject('/api/session')).formats.find((format: { id: string }) => format.id === 'idml').experimental, true);
    const response = await upload(server, cookie, fixture(), 'manual.idml');
    assert.equal(response.statusCode, 202, response.body);
    const id = json(response).id;
    assert.equal((await finished(server, cookie, id)).status, 'done');
    const url = `/api/jobs/${id}/paragraphs/0`;
    const opened = json(await server.app.inject({ url, headers: { cookie } }));
    const save = await server.app.inject({ method: 'PUT', url, headers: { cookie }, payload: { segments: opened.segments.map((segment: { source: string }) => segment.source.replace('Hello', 'Greetings')) } });
    assert.equal(save.statusCode, 200, save.body);
    await server.workspace.idle();
    const download = () => server.app.inject({ url: `/api/download/${id}`, headers: { cookie } });
    assert.match(new AdmZip((await download()).rawPayload).readAsText('Stories/Story_u1.xml'), /Greetings world/);
    assert.equal((await server.app.inject({ method: 'DELETE', url: `${url}/edit`, headers: { cookie } })).statusCode, 200);
    await server.workspace.idle();
    assert.match(new AdmZip((await download()).rawPayload).readAsText('Stories/Story_u1.xml'), /Hello world/);
  } finally { await server.close(); }
});

test('all stories are read once, including parent-page, hidden, locked and unreferenced stories', () => {
  const zip = new AdmZip(fixture());
  zip.updateFile('designmap.xml', Buffer.from('<Document><Story src="Stories/Story_u1.xml"/><Story src="Stories/Story_u1.xml"/><MasterSpread src="MasterSpreads/master.xml"/></Document>'));
  zip.addFile('Stories/hidden.xml', Buffer.from('<Story Self="hidden" Visible="false" Locked="true"><ParagraphStyleRange><CharacterStyleRange><Content>Hidden caption text</Content></CharacterStyleRange></ParagraphStyleRange></Story>'));
  zip.addFile('MasterSpreads/master.xml', Buffer.from('<MasterSpread><TextFrame ParentStory="hidden"/><Image Self="art"/><Content>Outside story</Content></MasterSpread>'));
  const document = openDocument(zip.toBuffer());
  assert.equal(document.units.length, 2);
  for (const unit of document.units) assert.ok(unit.write(unit.segments.map(text => text.replace('text', 'words'))));
  assert.match(new AdmZip(document.toBuffer()).readAsText('Stories/hidden.xml'), /Visible="false" Locked="true"/);
  assert.match(new AdmZip(document.toBuffer()).readAsText('Stories/hidden.xml'), /Hidden caption words/);
  const issues = document.startWriting({ from: 'en', to: 'ro', wantsRemedy: () => false }).finish();
  assert.ok(issues.some(issue => issue.partName === 'MasterSpreads/master.xml' && issue.source === 'Outside story'));
  assert.ok(issues.some(issue => issue.blockId.includes(':artwork:') && issue.detail.includes('Image')));
});

test('CLI enforces opt-in, rejects disguised IDML and supports offline identity output', async () => {
  const { mkdtemp, writeFile, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const directory = await mkdtemp(join(tmpdir(), 'otter-idml-cli-'));
  try {
    const input = join(directory, 'manual.idml'), output = join(directory, 'result.idml');
    const disguised = join(directory, 'manual.docx');
    const source = fixture();
    await writeFile(input, source);
    await writeFile(disguised, source);
    const run = (enabled: boolean, sourcePath = input, resultPath = output) => spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', sourcePath, resultPath, '--backend', 'identity'], {
      encoding: 'utf8', env: { ...process.env, EXPERIMENTAL_IDML: String(enabled), DB_PATH: join(directory, 'app.db') },
    });
    assert.equal(run(false).status, 1);
    const mismatch = run(false, disguised, join(directory, 'result.docx'));
    assert.equal(mismatch.status, 1);
    assert.match(mismatch.stderr, /wrong ending/);
    const translated = run(true);
    assert.equal(translated.status, 0, translated.stderr);
    assert.match(translated.stdout, /experimental/);
    assert.deepEqual(await readFile(output), source);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
