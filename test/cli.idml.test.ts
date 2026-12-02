import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, symlink, link, lstat, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { reserveIdmlOutput } from '../src/idml-output.js';
import { makeIdml } from './support/idml.js';

test('CLI IDML rejects all existing aliases before initializing usage or providers', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'idml-cli-'));
  const input = path.join(dir, 'input.idml'), existing = path.join(dir, 'existing.idml');
  const source = makeIdml();
  await writeFile(input, source); await writeFile(existing, 'existing');
  await symlink(input, path.join(dir, 'symlink.idml'));
  await link(input, path.join(dir, 'hardlink.idml'));
  await symlink(path.join(dir, 'absent'), path.join(dir, 'dangling.idml'));
  for (const name of ['input.idml', 'existing.idml', 'symlink.idml', 'hardlink.idml', 'dangling.idml']) {
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', input, path.join(dir, name)], {
      env: { ...process.env, EXPERIMENTAL_IDML: 'true', DB_PATH: path.join(dir, 'unused.db') }, encoding: 'utf8',
    });
    assert.equal(result.status, 1); assert.match(result.stderr, /must be a new file/);
    await assert.rejects(lstat(path.join(dir, 'unused.db')), { code: 'ENOENT' });
    assert.deepEqual(await readFile(input), source);
    assert.equal(await readFile(existing, 'utf8'), 'existing');
  }
  const output = path.join(dir, 'copy.idml');
  const success = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', input, output, '--backend', 'identity'], {
    env: { ...process.env, EXPERIMENTAL_IDML: 'true', DB_PATH: path.join(dir, 'usage.db') }, encoding: 'utf8',
  });
  assert.equal(success.status, 0, success.stderr); assert.deepEqual(await readFile(output), source);
  // Identification succeeds, but reconstruction parsing fails after reservation.
  const broken = new (await import('adm-zip')).default(source);
  broken.updateFile('Stories/main.xml', Buffer.from('<Story><broken>'));
  const invalid = path.join(dir, 'invalid.idml'), incomplete = path.join(dir, 'incomplete.idml');
  await writeFile(invalid, broken.toBuffer());
  const failure = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', invalid, incomplete, '--backend', 'identity'], {
    env: { ...process.env, EXPERIMENTAL_IDML: 'true', DB_PATH: path.join(dir, 'usage.db') }, encoding: 'utf8',
  });
  assert.equal(failure.status, 1);
  await assert.rejects(lstat(incomplete), { code: 'ENOENT' });
  assert.deepEqual(await readFile(input), source);
});

test('IDML reservation removes only its owned incomplete file', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'idml-reservation-'));
  const output = path.join(dir, 'copy.idml');
  const failed = await reserveIdmlOutput(output); await failed.close();
  await assert.rejects(lstat(output), { code: 'ENOENT' });
  const replaced = await reserveIdmlOutput(output);
  await unlink(output); await writeFile(output, 'replacement'); await replaced.close();
  assert.equal(await readFile(output, 'utf8'), 'replacement');
});
