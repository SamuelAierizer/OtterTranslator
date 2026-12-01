import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findLibreOffice, libreOfficeRenderer } from '../src/server/preview-renderer.js';
import { makeDocx, makePptx, makeXlsx } from './support/ooxml.js';

test('LibreOffice renders all three formats locally without modifying originals', { skip: process.env.TEST_PREVIEW_RENDERER !== 'true', timeout: 180_000 }, async () => {
  const executable = await findLibreOffice();
  assert.ok(executable, 'Install LibreOffice to run preview rendering checks');
  const directory = await mkdtemp(path.join(os.tmpdir(), 'otter-render-check-'));
  try {
    for (const [format, make] of [['docx', makeDocx], ['pptx', makePptx], ['xlsx', makeXlsx]] as const) {
      const original = make();
      const input = path.join(directory, `sample.${format}`);
      await writeFile(input, original);
      const pdf = await libreOfficeRenderer(executable)(input, `.${format}`, new AbortController().signal);
      assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
      assert.ok(pdf.length > 500);
      assert.deepEqual(await readFile(input), original);
      if (process.env.PREVIEW_ARTIFACTS_DIR) {
        const { mkdir } = await import('node:fs/promises');
        await mkdir(process.env.PREVIEW_ARTIFACTS_DIR, { recursive: true });
        await writeFile(path.join(process.env.PREVIEW_ARTIFACTS_DIR, `${format}.pdf`), pdf);
      }
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('conversion timeout and cancellation kill the converter and remove its temporary profile', { skip: process.platform === 'win32' }, async () => {
  const { readdir, chmod } = await import('node:fs/promises');
  const directory = await mkdtemp(path.join(os.tmpdir(), 'otter-render-timeout-'));
  const marker = path.join(directory, 'profile-path');
  const executable = path.join(directory, 'soffice');
  const input = path.join(directory, 'input.docx');
  try {
    await writeFile(input, makeDocx());
    // The fake process records its temporary working directory, then hangs like a broken converter.
    await writeFile(executable, `#!/bin/sh\npwd > '${marker}'\nsleep 30\n`);
    await chmod(executable, 0o700);
    await assert.rejects(libreOfficeRenderer(executable, 2000)(input, '.docx', new AbortController().signal), /timed out/);
    const temporary = (await readFile(marker, 'utf8')).trim();
    await assert.rejects(readdir(temporary), /ENOENT/);
    await assert.rejects(libreOfficeRenderer(executable)(input, '.docx', AbortSignal.timeout(2000)), /cancelled/);
    const cancelled = (await readFile(marker, 'utf8')).trim();
    await assert.rejects(readdir(cancelled), /ENOENT/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
