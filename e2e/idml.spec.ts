import { expect, test } from '@playwright/test';
import AdmZip from 'adm-zip';

test('experimental IDML status is visible before translating', async ({ page }) => {
  const session = await page.request.get('/api/session');
  const enabled = (await session.json()).formats.some((format: { id: string }) => format.id === 'idml');
  test.skip(!enabled, 'Run with EXPERIMENTAL_IDML=true to exercise the opt-in upload flow.');
  await page.goto('/signin');
  await page.getByRole('group', { name: 'Sign in or create an account' }).getByRole('button', { name: 'Create account' }).click();
  await page.getByLabel('Email').fill('idml-browser@example.com');
  await page.getByLabel('Password').fill('correct horse');
  await page.getByRole('button', { name: 'Create account' }).last().click();
  await expect(page).toHaveURL(/\/documents/);
  await page.goto('/documents/new');
  await expect(page.getByText('IDML translation is experimental.', { exact: false })).toBeVisible();
  const zip = new AdmZip();
  zip.addFile('mimetype', Buffer.from('application/vnd.adobe.indesign-idml-package'));
  zip.addFile('designmap.xml', Buffer.from('<Document><Story src="Stories/main.xml"/></Document>'));
  zip.addFile('Stories/main.xml', Buffer.from('<Story><ParagraphStyleRange><CharacterStyleRange><Content>Hello world</Content></CharacterStyleRange></ParagraphStyleRange></Story>'));
  await page.getByLabel('Document', { exact: true }).setInputFiles({ name: 'manual.idml', mimeType: 'application/vnd.adobe.indesign-idml-package', buffer: zip.toBuffer() });
  await page.getByRole('button', { name: 'Translate', exact: true }).click();
  await expect(page).toHaveURL(/\/documents\/[0-9a-f-]{36}$/);
  const download = page.getByRole('link', { name: /Download/ });
  await expect(download).toBeVisible({ timeout: 20_000 });
  const response = await page.request.get(`/api/download/${new URL(page.url()).pathname.split('/').pop()}`);
  expect(response.ok()).toBe(true);
  expect(new AdmZip(await response.body()).readAsText('Stories/main.xml')).toContain('Hello world');
});
