import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { knownFormat } from '../src/engine/formats/index.js';
import { translateDocument } from '../src/engine/index.js';
import { offlineIdmlBackend } from '../test/support/idml.js';
import { buildServer } from '../src/server/index.js';

const temp = await mkdtemp(path.join(os.tmpdir(), 'otter-e2e-'));
Object.assign(process.env, { DB_PATH: path.join(temp, 'app.db'), ORIGIN: 'http://127.0.0.1:3011', NODE_ENV: 'test' });
const server = await buildServer({ translate: (bytes, options) => translateDocument(bytes, knownFormat(bytes)?.id === 'idml' ? { ...options, backendImpl: offlineIdmlBackend, verify: false } : options), logger: false, config: { outputDir: path.join(temp, 'files'), demo: true, origin: 'http://127.0.0.1:3011' } });
await server.app.listen({ host: '127.0.0.1', port: 3011 });
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { void server.close().then(() => process.exit(0)); });
