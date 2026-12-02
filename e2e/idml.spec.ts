import { expect, test } from '@playwright/test';
import AdmZip from 'adm-zip';
import { makeIdml } from '../test/support/idml.js';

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
  await expect(page.getByText('The original stays unchanged.', { exact: false })).toBeVisible();
  await page.getByLabel('Document', { exact: true }).setInputFiles({ name: 'manual.idml', mimeType: 'application/vnd.adobe.indesign-idml-package', buffer: makeIdml() });
  await page.getByRole('button', { name: 'Translate', exact: true }).click();
  await expect(page).toHaveURL(/\/documents\/[0-9a-f-]{36}$/);
  const download = page.getByRole('link', { name: 'Download translated copy' });
  await expect(download).toBeVisible({ timeout: 20_000 });
  const response = await page.request.get(`/api/download/${new URL(page.url()).pathname.split('/').pop()}`);
  expect(response.ok()).toBe(true);
  expect(new AdmZip(await response.body()).readAsText('Stories/main.xml')).toContain('Salut lume');
  expect(response.headers()['content-disposition']).toContain('manual_translated_ro.idml');
  await expect(page.getByText('IDML draft — desktop layout review required.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Side by side', exact: true })).toHaveCount(0);
  const id = new URL(page.url()).pathname.split('/').pop();
  expect((await (await page.request.get(`/api/jobs/${id}`)).json()).review_state).toBe('review_required');
  await page.getByText('Salut lume', { exact: true }).click();
  await page.getByRole('textbox', { name: 'Translation', exact: true }).fill('Buna lume');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(async () => new AdmZip(await (await page.request.get(`/api/download/${id}`)).body()).readAsText('Stories/main.xml')).toContain('Buna lume');
  await page.getByRole('button', { name: 'Undo correction', exact: true }).click();
  await expect.poll(async () => new AdmZip(await (await page.request.get(`/api/download/${id}`)).body()).readAsText('Stories/main.xml')).toContain('Salut lume');
});

test('IDML is unavailable by default and INDD explains desktop export', async ({ request }) => {
  const session = await (await request.get('/api/session')).json();
  expect(session.nativeInDesign.available).toBe(false);
  const enabled = session.formats.some((format: { id: string }) => format.id === 'idml');
  await request.post('/api/auth/signup', { data: { email: 'idml-off@example.com', password: 'correct horse' } });
  if (!enabled) {
    const response = await request.post('/api/upload', { multipart: { from: 'en', to: 'ro', file: { name: 'manual.idml', mimeType: 'application/octet-stream', buffer: makeIdml() } } });
    expect(response.status()).toBe(400);
    expect(await response.text()).toContain('disabled');
  }
  const response = await request.post('/api/upload', { multipart: { from: 'en', to: 'ro', file: { name: 'manual.indd', mimeType: 'application/octet-stream', buffer: Buffer.from('synthetic') } } });
  expect(response.status()).toBe(400);
  expect(await response.text()).toContain('Export an IDML copy');
});
