import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { makeDocx, makePptx, makeXlsx } from '../test/support/ooxml.js';

test('real Office previews render side by side, refresh corrections and work on small screens', async ({ page }) => {
  test.skip(process.env.TEST_PREVIEW_RENDERER !== 'true', 'Requires local LibreOffice; enable with TEST_PREVIEW_RENDERER=true');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/signin');
  await page.getByRole('group', { name: 'Sign in or create an account' }).getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Email').fill('preview@example.com');
  await page.getByLabel('Password').fill('correct horse');
  await page.getByRole('button', { name: 'Create account' }).last().click();
  await expect(page).toHaveURL(/\/documents/);
  for (const [format, make] of [['docx', makeDocx], ['pptx', makePptx], ['xlsx', makeXlsx]] as const) {
    await page.goto('/documents/new');
    await page.getByLabel('Document', { exact: true }).setInputFiles({ name: `preview.${format}`, mimeType: 'application/octet-stream', buffer: make() });
    await page.getByRole('button', { name: 'Translate', exact: true }).click();
    const original = page.getByRole('region', { name: 'Original', exact: true });
    const translated = page.getByRole('region', { name: 'Translation', exact: true });
    const canvas = (region: typeof original) => region.locator('canvas.opacity-100').first();
    await expect(canvas(original)).toBeVisible({ timeout: 60_000 });
    await expect(canvas(translated)).toBeVisible({ timeout: 60_000 });
    expect(await canvas(original).evaluate((element: HTMLCanvasElement) => element.width > 0 && element.height > 0)).toBe(true);
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect(page.getByRole('button', { name: 'Fit width' })).toHaveText('125%');
    await page.getByRole('button', { name: 'Fit width' }).click();
    if (process.env.SHOTS_DIR) {
      mkdirSync(process.env.SHOTS_DIR, { recursive: true });
      await page.screenshot({ path: `${process.env.SHOTS_DIR}/preview-${format}.png` });
    }
    if (format === 'docx') {
      const jobId = new URL(page.url()).pathname.split('/').pop();
      const statusUrl = `/api/jobs/${jobId}/preview`;
      const version = (await (await page.request.get(statusUrl)).json()).version;
      await page.getByRole('button', { name: 'Text', exact: true }).click();
      await page.locator('[data-paragraph="1"]').click();
      await page.getByRole('textbox', { name: 'Translation', exact: true }).fill('Updated preview text.');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Undo correction' })).toBeVisible();
      await expect.poll(async () => (await (await page.request.get(statusUrl)).json()).version, { timeout: 60_000 }).toBeGreaterThan(version);
      const nextVersion = (await (await page.request.get(statusUrl)).json()).version;
      const refreshed = page.waitForResponse((response) => response.url().includes(`/preview/result.pdf?v=${nextVersion}`) && response.ok());
      await page.getByRole('button', { name: 'Side by side', exact: true }).click();
      await refreshed;
      await expect(canvas(translated)).toBeVisible();
      if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/preview-corrected.png` });
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(original).toHaveCount(0);
      await expect(canvas(translated)).toBeVisible();
      await page.getByRole('button', { name: 'Original', exact: true }).click();
      await expect(canvas(original)).toBeVisible();
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  }
  expect(errors).toEqual([]);
});
