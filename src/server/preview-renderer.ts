/** Office-to-PDF conversion runs locally, without translation requests or a shared Office profile. */
import { spawn } from 'node:child_process';
import { constants, existsSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { preparePreview } from '../engine/formats/preview.js';
import { officeRendering } from '../engine/formats/office.js';
import { detectFormat } from '../engine/formats/index.js';

export type PreviewRenderer = (input: string, extension: string, signal: AbortSignal, workDirectory?: string) => Promise<Buffer>;
const MAX_PDF_BYTES = 32 * 1024 * 1024;

export async function findLibreOffice(explicit = process.env.LIBREOFFICE_PATH): Promise<string | null> {
  const candidates = explicit ? [explicit] : [
    '/Applications/LibreOffice.app/Contents/MacOS/soffice',
    ...(process.env.PATH ?? '').split(path.delimiter).map((directory) => path.join(directory, 'soffice')),
  ];
  for (const file of candidates) {
    try { await fs.access(file, constants.X_OK); return file; } catch { /* Try the next installation. */ }
  }
  return null;
}

export function libreOfficeRenderer(executable: string, timeoutMs = 60_000): PreviewRenderer {
  return async (input, extension, signal, workDirectory) => {
    signal.throwIfAborted();
    const directory = await fs.mkdtemp(path.join(workDirectory ?? os.tmpdir(), 'otter-preview-'));
    try {
      const profile = path.join(directory, 'profile');
      await fs.mkdir(path.join(profile, 'user'), { recursive: true });
      // Never execute document macros or fetch linked content on opening a document.
      await fs.writeFile(path.join(profile, 'user/registrymodifications.xcu'), `<?xml version="1.0"?><oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item><item oor:path="/org.openoffice.Office.Common/Load"><prop oor:name="UpdateDocMode" oor:op="fuse"><value>0</value></prop></item></oor:items>`);
      const document = path.join(directory, `document${extension}`);
      const original = await fs.readFile(input);
      const format = detectFormat(original);
      await fs.writeFile(document, preparePreview(original));
      const adapter = officeRendering[format.id];
      if (!adapter) throw new Error('Renderer unavailable');
      const settings = { PageRange: '1-300', ExportBookmarks: true, ExportBookmarksToPDFDestination: true, ...adapter.options };
      const options = Object.fromEntries(Object.entries(settings).map(([key, value]) => [key, { type: typeof value, value: String(value) }]));
      const filter = `${adapter.filter}:${JSON.stringify(options)}`;
      await new Promise<void>((resolve, reject) => {
        const child = spawn(executable, [
          `-env:UserInstallation=${pathToFileURL(profile).href}`, '--headless', '--nologo', '--nodefault', '--norestore',
          '--convert-to', `pdf:${filter}`, '--outdir', directory, document,
        ], { cwd: directory, stdio: 'ignore', detached: process.platform !== 'win32',
          env: { PATH: process.env.PATH, HOME: directory, TMPDIR: directory, LANG: process.env.LANG ?? 'en_US.UTF-8', SAL_USE_VCLPLUGIN: 'svp' },
        });
        let timedOut = false;
        const kill = (): void => {
          try { if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { /* Already exited. */ }
        };
        const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
        signal.addEventListener('abort', kill, { once: true });
        if (signal.aborted) kill();
        const cleanup = (): void => { clearTimeout(timer); signal.removeEventListener('abort', kill); };
        child.once('error', (error) => { cleanup(); reject(error); });
        child.once('close', (code) => {
          cleanup();
          if (signal.aborted) reject(new Error('Preview cancelled'));
          else if (timedOut) reject(new Error('Preview conversion timed out'));
          else if (code !== 0) reject(new Error('Preview conversion failed'));
          else resolve();
        });
      });
      const pdf = path.join(directory, 'document.pdf');
      if (!existsSync(pdf) || (await fs.stat(pdf)).size > MAX_PDF_BYTES) throw new Error('Preview missing or too large');
      const buffer = await fs.readFile(pdf);
      if (!buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('Invalid preview');
      return buffer;
    } finally { await fs.rm(directory, { recursive: true, force: true }); }
  };
}
