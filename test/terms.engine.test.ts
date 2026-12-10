import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TermList, withoutAnnotations } from '../src/engine/terms.js';
import { translateDocument } from '../src/engine/index.js';
import { DictionaryBackend, makeDocx } from './support/ooxml.js';
import AdmZip from 'adm-zip';

const terms = new TermList([
  { source: 'grant', target: 'subvenție' },
  { source: 'board', target: 'consiliu', wrong: ['tablă'] },
  { source: 'draft', target: 'proiect', checkOnly: true },
]);

test('prescribed words are marked for the provider, whole words only', () => {
  assert.equal(terms.annotate('The grant and the Grants'), 'The <mstrans:dictionary translation="subvenție">grant</mstrans:dictionary> and the Grants');
  assert.equal(terms.annotate('A draft'), 'A draft', 'words that are only checked are not sent');
});

test('markers are never taken for text', () => {
  assert.equal(terms.annotate('[f1]grant[/f1]'), '[f1]<mstrans:dictionary translation="subvenție">grant</mstrans:dictionary>[/f1]');
  assert.deepEqual(new TermList([{ source: 'f1', target: 'x' }]).present('[f1]text[/f1]'), []);
});

test('annotations are removed from a reply, and the words stay', () => {
  assert.equal(withoutAnnotations('o <mstrans:dictionary translation="a">b</mstrans:dictionary> c'), 'o b c');
});

test('a prescribed word that is missing from the translation is found', () => {
  assert.deepEqual(terms.missing('The board met', 'Tabla s-a întâlnit').map((term) => term.source), ['board']);
  assert.deepEqual(terms.missing('The board met', 'Consiliul s-a întâlnit'), []);
  assert.equal(terms.size, 3);
});

test('known wrong translations are replaced where the word is in the source', () => {
  assert.equal(terms.correct('The board met', 'La tablă s-a întâlnit'), 'La consiliu s-a întâlnit');
  assert.equal(terms.correct('Nothing here', 'La tablă'), 'La tablă');
});

test('words reach the translator and wrong translations are replaced in the document', async () => {
  const backend = new DictionaryBackend();
  Object.assign(backend, { translateBatch: async (texts: string[]) => texts.map((text) => text.replace(/<[^>]+>/g, '').replace('world', 'tablă')) });
  const output = await translateDocument(makeDocx(), { from: 'en', to: 'ro', backendImpl: backend, verify: false, terms: [{ source: 'world', target: 'lume', wrong: ['tablă'] }] });
  assert.match(new AdmZip(output).readAsText('word/document.xml'), /lume/);
  assert.doesNotMatch(new AdmZip(output).readAsText('word/document.xml'), /tablă/);
});

test('terms are recognised with grammatical endings in the source and the translation', () => {
  const list = new TermList([
    { source: 'egyházközség', target: 'parohia' },
    { source: 'gondnok', target: 'curatorul' },
    { source: 'Szent István', target: 'Sfântul Ștefan' },
    { source: 'kép', target: 'imagine' },
  ]);
  assert.deepEqual(list.present('Az egyházközségnek új gondnoka van.').map((term) => term.source), ['egyházközség', 'gondnok']);
  assert.deepEqual(list.present('Szent Istvánnak'), [list.present('Szent István')[0]]);
  assert.deepEqual(list.present('A képek'), [], 'short words match exactly');
  assert.deepEqual(list.missing('Az egyházközség jelentése', 'Raportul anual al parohiei'), []);
  assert.deepEqual(list.missing('A gondnok aláír', 'Curatorului îi revine'), []);
  assert.deepEqual(list.missing('Az egyházközség jelentése', 'Raportul anual al comunității').map((term) => term.target), ['parohia']);
  assert.deepEqual(list.missing('Szent István napja', 'Ziua Sfântului Ștefan'), []);
  assert.equal(list.annotate('Az egyházközségnek'), 'Az egyházközségnek', 'only exact words are sent to the provider');
});
