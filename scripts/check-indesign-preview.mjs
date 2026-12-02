/** Offline evaluation of a published design-renderer Worker. No provider requests or uploads. */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';

const [input, workerPath, outputDirectory] = process.argv.slice(2);
if (!input || !workerPath || !outputDirectory) {
  throw new Error('Usage: node scripts/check-indesign-preview.mjs input.indd /path/to/adobe-container.worker.js /output/directory');
}
const [source, worker] = await Promise.all([readFile(input), readFile(workerPath)]);
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
});
try {
  const page = await browser.newPage();
  // Fulfil only these local in-memory URLs; private input never leaves the machine.
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url === 'http://indesign.local/') {
      await route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Local InDesign preview evaluation</title><h1>Embedded preview only</h1><p>This is not a full document rendering.</p>' });
    } else if (url === 'http://indesign.local/worker.js') {
      await route.fulfill({ contentType: 'text/javascript', body: worker });
    } else if (url === 'http://indesign.local/input.indd') {
      await route.fulfill({ contentType: 'application/octet-stream', body: source });
    } else await route.abort();
  });
  await page.goto('http://indesign.local/');
  const response = await page.evaluate(async () => {
    const buffer = await (await fetch('/input.indd')).arrayBuffer();
    const worker = new Worker('/worker.js', { type: 'module' });
    try {
      const response = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Worker timed out')), 30_000);
        worker.onmessage = ({ data }) => { clearTimeout(timeout); resolve(data); };
        worker.onerror = (error) => { clearTimeout(timeout); reject(new Error(error.message)); };
        worker.postMessage({ type: 'parse', id: 1, format: 'indd', buffer }, [buffer]);
      });
      if (!response.ok) throw new Error(response.error.message);
      const result = response.result;
      if (result.preview) {
        const image = new Image();
        image.src = URL.createObjectURL(new Blob([result.preview.bytes], { type: result.preview.mimeType }));
        await image.decode();
        document.body.appendChild(image);
      }
      return { ...result, xmp: undefined, preview: result.preview ? { ...result.preview, bytes: undefined } : undefined };
    } finally { worker.terminate(); }
  });
  await mkdir(outputDirectory, { recursive: true });
  await writeFile(path.join(outputDirectory, 'report.json'), JSON.stringify(response, null, 2));
  await page.screenshot({ path: path.join(outputDirectory, 'embedded-preview.png'), fullPage: true });
  console.log(JSON.stringify(response, null, 2));
} finally { await browser.close(); }
