import { pathToFileURL } from 'url';
import { buildServer } from './app.js';

export { buildServer, downloadName } from './app.js';
export type { OtterServer, ServerOptions } from './app.js';
export { purgeExpiredOutputs } from './retention.js';

async function main(): Promise<void> {
  const { app, close } = await buildServer();
  let closing = false;
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, (): void => {
      if (closing) return;
      closing = true;
      close().catch((error: unknown): void => { console.error(error); process.exitCode = 1; });
    });
  }
  try {
    await app.listen({ port: Number(process.env.PORT || 3000), host: '0.0.0.0' });
  } catch (error) {
    app.log.error(error);
    await close();
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
