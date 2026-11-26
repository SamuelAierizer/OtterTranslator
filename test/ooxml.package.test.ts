import test from 'node:test';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import { DOMParser } from '@xmldom/xmldom';
import { DocumentTooLargeError, MalformedFileError } from '../src/engine/errors.js';
import { DocxHandler } from '../src/engine/formats/docx/handler.js';
import { DEFAULT_LIMITS, limitsFromEnv } from '../src/engine/formats/ooxml/limits.js';
import { openDocument } from '../src/engine/formats/index.js';
import { PptxHandler } from '../src/engine/formats/pptx/handler.js';
import { makeDocx, makePptx } from './support/ooxml.js';

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

function docxWith(extra: Record<string, string> = {}, document = `<w:document ${W}/>`): Buffer {
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from('<Types/>'));
  zip.addFile('word/document.xml', Buffer.from(document));
  for (const [name, content] of Object.entries(extra)) zip.addFile(name, Buffer.from(content));
  return zip.toBuffer();
}

test('what is not a package, or lacks its main part, is refused as damaged', () => {
  assert.throws(() => new DocxHandler(Buffer.from('not a zip')), MalformedFileError);
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from('<Types/>'));
  assert.throws(() => new DocxHandler(zip.toBuffer()), /damaged or is not a Word document/);
});

test('a presentation opened as a Word file is refused', () => {
  assert.throws(() => new DocxHandler(makePptx()), MalformedFileError);
  assert.throws(() => openDocument(makeDocx(), 'pptx'), MalformedFileError);
});

test('an archive that unpacks to too much, or too fast, is refused', () => {
  const zip = new AdmZip();
  zip.addFile('[Content_Types].xml', Buffer.from('<Types/>'));
  zip.addFile('word/document.xml', Buffer.from('<x/>'));
  zip.addFile('word/big.xml', Buffer.alloc(2 * 1024 * 1024));
  assert.throws(() => new DocxHandler(zip.toBuffer(), { ...DEFAULT_LIMITS, maxUncompressedBytes: 1024 * 1024 }), DocumentTooLargeError);
  assert.throws(() => new DocxHandler(zip.toBuffer(), { ...DEFAULT_LIMITS, maxRatio: 10 }), DocumentTooLargeError);
});

test('a part over the size limit is refused before it is parsed', () => {
  const handler = new DocxHandler(docxWith({}, `<w:document ${W}>${' '.repeat(2048)}</w:document>`), { ...DEFAULT_LIMITS, maxPartBytes: 1024 });
  assert.throws(() => handler.load(), DocumentTooLargeError);
});

test('limits can be set in the environment; nonsense is ignored', () => {
  assert.equal(limitsFromEnv({ MAX_UNCOMPRESSED_MB: '10' }).maxUncompressedBytes, 10 * 1024 * 1024);
  assert.equal(limitsFromEnv({ MAX_UNCOMPRESSED_MB: 'lots' }).maxUncompressedBytes, DEFAULT_LIMITS.maxUncompressedBytes);
});

test('document type declarations and entities are refused', () => {
  const handler = new DocxHandler(docxWith({}, `<!DOCTYPE d [<!ENTITY s SYSTEM "file:///etc/passwd">]><w:document ${W}>&s;</w:document>`));
  assert.throws(() => handler.load(), MalformedFileError);
});

test('@xmldom/xmldom does not resolve external entities', () => {
  const dom = new DOMParser().parseFromString('<!DOCTYPE root [<!ENTITY secret SYSTEM "file:///etc/passwd">]><root>&secret;</root>', 'application/xml');
  assert.equal(dom.documentElement.textContent, '&secret;');
});

test('Word notes and comments are found, with or without relationships', () => {
  const parts = new DocxHandler(docxWith({
    'word/footnotes.xml': `<w:footnotes ${W}/>`,
    'word/endnotes.xml': `<w:endnotes ${W}/>`,
    'word/comments.xml': `<w:comments ${W}/>`,
    'word/_rels/document.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>',
  })).load();
  assert.deepEqual(parts.sort(), ['word/comments.xml', 'word/document.xml', 'word/endnotes.xml', 'word/footnotes.xml']);
});

test('relationship targets resolve against the part that holds them', () => {
  const slides = new PptxHandler(makePptx()).load();
  assert.deepEqual(slides.map(({ part, number }) => [part, number]), [['ppt/slides/slide1.xml', 1]]);
});

test('files in the strict dialect are refused with a way out', () => {
  const strictDoc = docxWith({}, '<w:document xmlns:w="http://purl.oclc.org/ooxml/wordprocessingml/main"/>');
  assert.throws(() => new DocxHandler(strictDoc).load(), /strict.*Save As/);
});
