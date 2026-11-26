import assert from 'node:assert/strict';
import { test } from 'node:test';
import AdmZip from 'adm-zip';
import { translateDocument } from '../src/engine/index.js';
import { detectFormat, openDocument } from '../src/engine/formats/index.js';
import { DictionaryBackend, makeDocx, makePptx, makeXlsx } from './support/ooxml.js';

const read = (buffer: Buffer, part: string): string => new AdmZip(buffer).readAsText(part);
const translate = (buffer: Buffer, backend = new DictionaryBackend()) => translateDocument(buffer, { from: 'en', to: 'ro', backendImpl: backend, verify: false });

test('each kind of file is recognised by its content', () => {
  assert.equal(detectFormat(makeDocx()).id, 'docx');
  assert.equal(detectFormat(makePptx()).id, 'pptx');
  assert.equal(detectFormat(makeXlsx()).id, 'xlsx');
});

test('docx: text is translated, formatting and structure stay', async () => {
  const output = await translate(makeDocx());
  const xml = read(output, 'word/document.xml');
  assert.match(xml, /Anual raport/);
  assert.match(xml, /<w:b\/>/);
  assert.match(xml, /<w:tbl>/);
  assert.match(xml, /mare lume/);
});

test('pptx: slide text and picture descriptions are translated, bold stays', async () => {
  const output = await translate(makePptx());
  const xml = read(output, 'ppt/slides/slide1.xml');
  assert.match(xml, /Bun venit acasa/);
  assert.match(xml, /descr="Sigla firmei"/);
  assert.match(xml, /b="1"/);
  assert.match(xml, /mare lume/);
});

test('xlsx: texts are translated, numbers and formulas stay', async () => {
  const output = await translate(makeXlsx());
  assert.match(read(output, 'xl/sharedStrings.xml'), /Salut lume/);
  const sheet = read(output, 'xl/worksheets/sheet1.xml');
  assert.match(sheet, /<f>B1\*2<\/f>/);
  assert.match(sheet, /<v>42<\/v>/);
});

test('an unchanged translator leaves the text of every format as it was', async () => {
  for (const make of [makeDocx, makePptx, makeXlsx]) {
    const input = make();
    const before = openDocument(input).units.map((unit) => unit.read(unit.segments));
    const output = await translate(input, Object.assign(new DictionaryBackend(), { translateBatch: async (texts: string[]) => texts }));
    assert.deepEqual(openDocument(output).units.map((unit) => unit.read(unit.segments)), before);
  }
});

test('a file that is not a package is refused with a plain message', () => {
  assert.throws(() => openDocument(Buffer.from('not a zip')), /damaged or is not a/);
});
