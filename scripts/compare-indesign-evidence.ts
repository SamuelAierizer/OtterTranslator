/** Offline metadata only; never opens documents or contacts a worker/provider. */
import { open } from 'node:fs/promises';
import { compareManifest } from '../src/qualification/compare.js';

try {
  if (process.argv.length !== 3) throw new Error('usage');
  const file = await open(process.argv[2], 'r');
  let bytes: Buffer;
  try {
    if (!(await file.stat()).isFile()) throw new Error('input');
    bytes = Buffer.alloc(1024 * 1024 + 1);
    let size = 0;
    while (size < bytes.length) {
      const read = await file.read(bytes, size, bytes.length - size, null);
      if (!read.bytesRead) break;
      size += read.bytesRead;
    }
    if (size > 1024 * 1024) throw new Error('size');
    bytes = bytes.subarray(0, size);
  } finally { await file.close(); }
  const report = compareManifest(JSON.parse(bytes.toString('utf8')));
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exitCode = report.comparison === 'clear' ? 0 : 1;
} catch {
  // Never echo input, paths, exception text or unknown fields.
  process.stderr.write('Invalid qualification manifest. Usage: node --import tsx scripts/compare-indesign-evidence.ts manifest.json (maximum 1 MiB)\n');
  process.exitCode = 2;
}
