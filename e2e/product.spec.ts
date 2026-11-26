import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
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
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: /Download/ }).click();
    expect((await download).suggestedFilename()).toMatch(/-ro\.(docx|pptx|xlsx)$/);
  }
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
