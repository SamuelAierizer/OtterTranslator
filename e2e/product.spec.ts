import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import AdmZip from 'adm-zip';
import { makeDocx, makePptx, makeXlsx } from '../test/support/ooxml.js';

const shots = process.env.SHOTS_DIR;
const shoot = async (page: Page, name: string): Promise<void> => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: `${shots}/${name}.png` }); } };

const FILES = [
  { name: 'report.docx', buffer: makeDocx(), mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  { name: 'deck.pptx', buffer: makePptx(), mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
  { name: 'budget.xlsx', buffer: makeXlsx(), mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
];

test('create an account, translate each kind of file, read, correct and download', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/signin$/);
  await shoot(page, '01-signin');
  await page.getByRole('group', { name: 'Sign in or create an account' }).getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Email').fill('ana@example.com');
  await page.getByLabel('Password').fill('correct horse');
  await page.getByRole('button', { name: 'Create account' }).last().click();
  await expect(page).toHaveURL(/\/documents/);
  await expect(page.getByRole('heading', { name: 'New translation' })).toBeVisible();
  await shoot(page, '02-new');

  for (const file of FILES) {
    await page.goto('/documents/new');
    await page.getByLabel('Document', { exact: true }).setInputFiles(file);
    await expect(page.getByText(file.name)).toBeVisible();
    await page.getByRole('button', { name: 'Translate', exact: true }).click();
    await expect(page).toHaveURL(/\/documents\/[0-9a-f-]{36}$/);
    await expect(page.locator('main :visible', { hasText: 'Ready' }).first()).toBeVisible({ timeout: 20_000 });
    await shoot(page, `03-${file.name}`);
    if (file.name.endsWith('.docx')) {
      const textView = page.getByRole('button', { name: 'Text', exact: true });
      if (await textView.count()) await textView.click();
      await page.locator('[data-paragraph="1"]').click();
      const editor = page.getByRole('textbox', { name: 'Translation', exact: true });
      await expect(editor).toBeVisible();
      await editor.fill('Greetings from the browser test.');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Undo correction' })).toBeVisible();
      const jobId = new URL(page.url()).pathname.split('/').pop();
      await expect.poll(async () => {
        const response = await page.request.get(`/api/download/${jobId}`);
        return response.ok() ? new AdmZip(await response.body()).readAsText('word/document.xml') : '';
      }).toContain('Greetings from the browser test.');
      await page.getByRole('button', { name: 'Undo correction' }).click();
      await expect.poll(async () => {
        const response = await page.request.get(`/api/download/${jobId}`);
        return response.ok() ? new AdmZip(await response.body()).readAsText('word/document.xml') : 'Greetings from the browser test.';
      }).not.toContain('Greetings from the browser test.');
      await page.locator('[data-paragraph="1"]').click();
      await editor.fill('Remembered greetings.');
      await page.getByRole('checkbox', { name: 'Remember for future documents' }).check();
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Undo correction' })).toBeVisible();
    }
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: /Download/ }).click();
    expect((await download).suggestedFilename()).toMatch(/-ro\.(docx|pptx|xlsx)$/);
  }
  await page.goto('/knowledge');
  const remembered = page.getByRole('list', { name: 'Remembered corrections' });
  await expect(remembered).toContainText('Remembered greetings.');
  await remembered.getByRole('button', { name: /Forget the correction/ }).click();
  await expect(remembered).toHaveCount(0);
  await page.goto('/documents/new');
  const documents = page.getByRole('link', { name: /report|deck|budget/ });
  await expect(documents).toHaveCount(3);
  await shoot(page, '05-document-list');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { name: 'New translation' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose a file' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shoot(page, '06-mobile-new');

});

test('the other areas open for a signed-in person', async ({ page }) => {
  await page.goto('/signin');
  await page.getByLabel('Email').fill('bo@example.com');
  await page.getByLabel('Password').fill('correct horse');
  await page.getByRole('group', { name: 'Sign in or create an account' }).getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: 'Create account' }).last().click();
  await expect(page).toHaveURL(/\/documents/);
  for (const [label, heading] of [['Usage', 'Usage'], ['Knowledge', 'Knowledge'], ['Account', 'Account']] as const) {
    await page.getByRole('link', { name: label, exact: true }).first().click();
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible();
    await shoot(page, `04-${label.toLowerCase()}`);
  }
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await expect(page).toHaveURL(/\/signin/);
});

 test('light is the default on dark devices; dark and system are opt-in', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/signin');
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await page.evaluate(() => localStorage.setItem('otter.theme', 'dark'));
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.evaluate(() => localStorage.setItem('otter.theme', 'system'));
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).not.toHaveClass(/dark/);
});
