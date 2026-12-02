import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { signUp, startServer } from './support/server.js';
import { getDb } from '../src/server/db.js';
import { accountBackend, requireTranslationAccess } from '../src/server/credentials.js';
import { SqliteQuotaStore } from '../src/server/quota.js';
import { loadConfig } from '../src/server/config.js';
import type { User } from '../src/server/types.js';

test('BYOK storage, account isolation, administrator gates and revocation', async () => {
  const oldAdmin = process.env.ADMIN_EMAILS;
  const oldEncryption = process.env.CREDENTIAL_ENCRYPTION_KEY;
  process.env.ADMIN_EMAILS = 'admin@example.com';
  process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  const server = await startServer();
  try {
    const owner = await signUp(server, 'admin@example.com');
    const member = await signUp(server, 'member@example.com');
    const other = await signUp(server, 'other@example.com');
    const request = (cookie: string, method: 'GET' | 'PUT' | 'DELETE', url: string, payload?: unknown) => server.app.inject({ method, url, payload, headers: { cookie } });
    const user = (await getDb().get<User>('SELECT * FROM users WHERE email=?', ['member@example.com']))!;
    const config = loadConfig({ DEMO: 'false' });
    await assert.rejects(requireTranslationAccess(config, user), /Add your own/);
    assert.equal((await request(member, 'PUT', '/api/admin/providers', {})).statusCode, 403);
    assert.equal((await request(member, 'PUT', '/api/credentials', { provider: 'google-cloud', key: 'secret-personal-key', plan: 'free' })).statusCode, 200);
    const stored = await getDb().get<{ secret: string }>('SELECT secret FROM provider_credentials WHERE scope=?', [user.id]);
    assert.ok(stored && !stored.secret.includes('secret-personal-key'));
    assert.ok(!(await request(member, 'GET', '/api/credentials')).body.includes('secret-personal-key'));
    assert.equal(JSON.parse((await request(other, 'GET', '/api/credentials')).body).personal, null);
    await requireTranslationAccess(config, user);
    const backend = await accountBackend(config, user, new SqliteQuotaStore());
    assert.equal(backend.name, 'google-cloud');
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async (_url, init) => {
        assert.equal((init?.headers as Record<string, string>)['X-Goog-Api-Key'], 'secret-personal-key');
        return new Response(JSON.stringify({ data: { translations: [{ translatedText: 'Salut' }] } }), { status: 200 });
      };
      await backend.translateBatch(['Hello'], 'en', 'ro');
      const month = new Date().toISOString().slice(0, 7);
      assert.equal(await new SqliteQuotaStore().getUsage(`${user.id}:google-cloud`, month), 5);
      assert.equal(await new SqliteQuotaStore().getUsage('google-cloud', month), 0);
    } finally { globalThis.fetch = originalFetch; }
    await request(member, 'DELETE', '/api/credentials');
    await assert.rejects(accountBackend(config, user, new SqliteQuotaStore()), /Add your own/);
    const accessUrl = `/api/admin/users/${user.id}/company-access`;
    assert.equal((await request(member, 'PUT', accessUrl, { allowed: true })).statusCode, 403);
    assert.equal((await request(owner, 'PUT', accessUrl, { allowed: true })).statusCode, 200);
    await requireTranslationAccess(config, user);
    await request(owner, 'PUT', accessUrl, { allowed: false });
    await assert.rejects(accountBackend(config, user, new SqliteQuotaStore()), /Add your own/);
    await request(member, 'PUT', '/api/credentials', { provider: 'google-cloud', key: 'another-key', plan: 'free' });
    await getDb().run('DELETE FROM users WHERE id=?', [user.id]);
    assert.equal(await getDb().get('SELECT 1 FROM provider_credentials WHERE scope=?', [user.id]), undefined);
  } finally {
    await server.close();
    if (oldAdmin === undefined) delete process.env.ADMIN_EMAILS; else process.env.ADMIN_EMAILS = oldAdmin;
    if (oldEncryption === undefined) delete process.env.CREDENTIAL_ENCRYPTION_KEY; else process.env.CREDENTIAL_ENCRYPTION_KEY = oldEncryption;
  }
});
