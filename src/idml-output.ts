/** Reserve an IDML copy before constructing a translation backend. */
import { open, lstat, unlink } from 'node:fs/promises';

export async function reserveIdmlOutput(filename: string) {
  const handle = await open(filename, 'wx').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST') throw new Error('IDML output must be a new file. Choose a different path; existing files and links cannot be overwritten.');
    throw error;
  });
  const owned = await handle.stat();
  let complete = false;
  return {
    async write(buffer: Buffer) { await handle.writeFile(buffer); await handle.sync(); complete = true; },
    async close() {
      await handle.close();
      if (!complete) {
        try {
          const current = await lstat(filename);
          if (current.dev === owned.dev && current.ino === owned.ino) await unlink(filename);
        } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      }
    },
  };
}
