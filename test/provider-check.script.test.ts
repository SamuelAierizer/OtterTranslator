import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('plain Node provider check resolves TypeScript and sends only one short, accounted request', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'otter-provider-check-'));
  // Preload the HTTP boundary so the real diagnostic/loader/backend run without spending credits.
  const preload = `
    import assert from 'node:assert/strict';
    let calls = 0;
    globalThis.fetch = async (url, options) => {
      assert.equal(++calls, 1);
      assert.equal(new URL(url).hostname, 'api.cognitive.microsofttranslator.com');
      assert.equal(new URL(url).searchParams.get('from'), 'hu');
      assert.equal(new URL(url).searchParams.get('to'), 'ro');
      assert.equal(options.headers['Ocp-Apim-Subscription-Key'], 'offline-test-key');
      assert.equal(options.headers['Ocp-Apim-Subscription-Region'], 'westeurope');
      assert.deepEqual(JSON.parse(options.body), [{ text: 'Jó reggelt!' }]);
      return new Response(JSON.stringify([{ translations: [{ text: 'Bună dimineața!' }] }]), { status: 200 });
    };
  `;
  try {
    const result = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(preload)}`, 'scripts/check-provider.ts'], {
      cwd: process.cwd(), encoding: 'utf8', timeout: 15_000,
      env: { ...process.env, DB_PATH: path.join(directory, 'app.db'), MS_TRANSLATOR_KEY: 'offline-test-key', MS_TRANSLATOR_REGION: 'westeurope' },
    });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /Jó reggelt! → Bună dimineața!/);
    assert.match(result.stdout, /Characters used: 11/);
    assert.doesNotMatch(result.stdout + result.stderr, /offline-test-key/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
