/** Load local settings and resolve TypeScript imports, including when invoked with plain Node. */
import { loadEnvFile } from 'node:process';
import { createRequire } from 'node:module';
const { register } = createRequire(import.meta.url)('tsx/esm/api');
try { loadEnvFile('.env'); } catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
}
register();
await import('./provider-check.js');
