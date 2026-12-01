import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const shoot = async (page: Page, name: string) => {
  if (process.env.SHOTS_DIR) {
    mkdirSync(process.env.SHOTS_DIR, { recursive: true });
    await page.screenshot({ path: `${process.env.SHOTS_DIR}/knowledge-${name}.png` });
  }
};

test('word lists guide first use and support adding, editing, searching, importing and deleting', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/signin');
  await page.getByRole('group', { name: 'Sign in or create an account' }).getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Email').fill('knowledge@example.com');
  await page.getByLabel('Password').fill('correct horse');
  await page.getByRole('button', { name: 'Create account' }).last().click();
  await page.getByRole('link', { name: 'Knowledge', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Keep the words that matter consistent.' })).toBeVisible();
  await shoot(page, '01-empty');
  await page.getByRole('button', { name: 'Create your first word list' }).click();
  await page.getByLabel('List name').fill('Annual reports');
  await page.getByRole('button', { name: 'Create list', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Your list is ready. Add the first term.' })).toBeVisible();
  await shoot(page, '02-first-list');
  await page.getByRole('button', { name: 'Add first term' }).click();
  await page.getByLabel('Original term', { exact: false }).fill('éves jelentés');
  await page.getByLabel('Preferred translation', { exact: false }).fill('raport anual');
  await page.getByRole('button', { name: 'Add term', exact: true }).click();
  const terms = page.getByRole('list', { name: 'Terms', exact: true });
  await expect(terms).toContainText('raport anual');
  await page.getByRole('button', { name: 'Edit éves jelentés', exact: true }).click();
  await page.getByLabel('Preferred translation', { exact: false }).fill('raportul anual');
  await page.getByText('More options', { exact: true }).click();
  await page.getByLabel('Translations to avoid').fill('dare de seamă');
  await page.getByLabel('Note (optional)').fill('Use in the yearly report.');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(terms).toContainText('raportul anual');
  await page.getByRole('textbox', { name: 'Search terms' }).fill('eves');
  await expect(terms.getByRole('listitem')).toHaveCount(1);
  await page.getByRole('textbox', { name: 'Search terms' }).fill('missing');
  await expect(page.getByText('No terms match “missing”.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await shoot(page, '03-import');
  await page.getByLabel('CSV or text table').setInputFiles({ name: 'terms.csv', mimeType: 'text/csv', buffer: Buffer.from('source,target\ngondnok,curator\n') });
  await page.getByRole('button', { name: 'Import terms', exact: true }).click();
  await expect(terms.getByRole('listitem')).toHaveCount(2);
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Export Annual reports' }).click();
  expect((await download).suggestedFilename()).toBe('words.csv');
  await shoot(page, '04-populated');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Add term', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await shoot(page, '05-mobile');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Remove gondnok', exact: true }).click();
  await page.getByRole('button', { name: 'Remove term', exact: true }).click();
  await expect(terms.getByRole('listitem')).toHaveCount(1);
  await page.getByRole('button', { name: 'Delete this list' }).click();
  await page.getByRole('button', { name: 'Delete list', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Create your first word list' })).toBeVisible();
  expect(errors).toEqual([]);
});
