import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromMarkup, toMarkup } from '../src/engine/backends/markup.ts';
import { MicrosoftTranslatorBackend } from '../src/engine/backends/ms-translator.ts';

test('markers travel as non-HTML inline tags and text is escaped', () => {
  const source = 'A [h1][f1]x & <y>[/f1][/h1][o2/]\tz[br/]w';
  const sent = toMarkup(source);
  assert.equal(sent, 'A <k1><f1>x &amp; &lt;y&gt;</f1></k1><o2/><t/>z<br/>w');
  assert.equal(fromMarkup(sent), source);
});

test('provider tag variants map back to bracket markers', () => {
  assert.equal(fromMarkup('<F1>a</F1> <o3></o3><BR> &#233;&amp;lt;'), '[f1]a[/f1] [o3/][br/] é&lt;');
});

test('Microsoft sends HTML markup and keeps sentence lengths when nothing was escaped', async () => {
  const saved = fetch;
  globalThis.fetch = (async (url, init) => {
    assert.equal(new URL(String(url)).searchParams.get('textType'), 'html');
    assert.deepEqual(JSON.parse(String(init!.body)), [{ text: 'Hi <k1>there</k1>.' }]);
    return Response.json([{ translations: [{ text: 'Szia <k1>ott</k1>.', sentLen: { srcSentLen: [18], transSentLen: [18] } }] }]);
  }) as typeof fetch;
  try {
    assert.deepEqual(await new MicrosoftTranslatorBackend('key').translateBatch(['Hi [h1]there[/h1].'], 'en', 'hu'), [{ text: 'Szia [h1]ott[/h1].', sentences: [[18, 18]] }]);
  } finally { globalThis.fetch = saved; }
});

test('Microsoft keeps plain paragraphs in plain mode and preserves order across both requests', async () => {
  const saved = fetch; const modes: Array<string | null> = [];
  globalThis.fetch = (async (url, init) => {
    modes.push(new URL(String(url)).searchParams.get('textType'));
    return Response.json(JSON.parse(String(init!.body)).map((x: { text: string }) => ({ translations: [{ text: x.text.toUpperCase() }] })));
  }) as typeof fetch;
  try {
    assert.deepEqual(await new MicrosoftTranslatorBackend('key').translateBatch(['a', '[f1]b[/f1]', 'c'], 'en', 'hu'), ['A', '[f1]B[/f1]', 'C']);
    assert.deepEqual(modes, [null, 'html']);
  } finally { globalThis.fetch = saved; }
});

test('Google sends marked paragraphs as HTML and plain ones as text', async () => {
  const { GoogleCloudTranslationBackend } = await import('../src/engine/backends/google-cloud.ts');
  const saved = fetch; const formats: string[] = [];
  globalThis.fetch = (async (_url, init) => {
    const body = JSON.parse(String(init!.body)); formats.push(body.format);
    return Response.json({ data: { translations: body.q.map((text: string) => ({ translatedText: text.replace('b', 'B').replace('&amp;', '&amp;amp;') })) } });
  }) as typeof fetch;
  try {
    assert.deepEqual(await new GoogleCloudTranslationBackend('key').translateBatch(['a', '[h1]b &[/h1]'], 'en', 'hu'), ['a', '[h1]B &amp;[/h1]']);
    assert.deepEqual(formats, ['text', 'html']);
  } finally { globalThis.fetch = saved; }
});

test('F-24 a space the provider left before a comma after a closing marker is removed', async () => {
  const { normalizeTranslation } = await import('../src/engine/tags.ts');
  assert.equal(normalizeTranslation('vizitați [h1]pagina[/h1] sau', 'látogasson el [h1]oldalra[/h1] , vagy'), 'látogasson el [h1]oldalra[/h1], vagy');
  assert.equal(normalizeTranslation('a [f1]b[/f1] .', 'x [f1]y[/f1] .'), 'x [f1]y[/f1] .', 'kept when the source has it');
  assert.equal(normalizeTranslation('voir [f1]ici[/f1] !', 'voir [f1]ici[/f1] !'), 'voir [f1]ici[/f1] !');
});
