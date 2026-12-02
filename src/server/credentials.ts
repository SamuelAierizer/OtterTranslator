import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { PROVIDERS, providerById } from '../engine/backends/providers.js';
import { createBackend } from '../engine/backends/index.js';
import { AuthError } from './auth.js';
import { getDb } from './db.js';
import type { Config } from './config.js';
import type { User, QuotaStore } from './types.js';

export const isAdmin = (user: User): boolean => (process.env.ADMIN_EMAILS || '').split(',').some(email => email.trim().toLowerCase() === user.email);
function encryptionKey(): Buffer {
  const key = Buffer.from(process.env.CREDENTIAL_ENCRYPTION_KEY || '', 'base64');
  if (key.length !== 32) throw new AuthError(503, 'Key storage is not configured. Contact the administrator.');
  return key;
}
function encrypt(value: string, scope: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(scope));
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}
function decrypt(value: string, scope: string): string {
  const data = Buffer.from(value, 'base64');
  const cipher = createDecipheriv('aes-256-gcm', encryptionKey(), data.subarray(0, 12));
  cipher.setAAD(Buffer.from(scope));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8');
}
interface Stored { scope: string; provider: string; secret: string; region: string | null; plan: string }
export async function credentialInfo(scope: string) {
  const row = await getDb().get<Stored>('SELECT * FROM provider_credentials WHERE scope=?', [scope]);
  return row ? { provider: row.provider, region: row.region, plan: row.plan, configured: true } : null;
}
export async function saveCredential(scope: string, input: { provider?: unknown; key?: unknown; region?: unknown; plan?: unknown }) {
  const provider = PROVIDERS.find(p => p.id === input.provider);
  if (!provider || typeof input.key !== 'string' || !input.key.trim() || input.key.length > 4096 || /[\r\n]/.test(input.key)) throw new AuthError(400, 'Choose a provider and enter a valid API key.');
  const plan = provider.plans.find(p => p.id === input.plan);
  if (!plan) throw new AuthError(400, 'Choose a usage plan.');
  const region = typeof input.region === 'string' ? input.region.trim() : '';
  if (region.length > 100 || (provider.region && !/^[a-z0-9-]+$/.test(region))) throw new AuthError(400, 'Enter the Microsoft resource region.');
  await getDb().run(`INSERT INTO provider_credentials(scope,provider,secret,region,plan) VALUES(?,?,?,?,?) ON CONFLICT(scope) DO UPDATE SET provider=excluded.provider,secret=excluded.secret,region=excluded.region,plan=excluded.plan`, [scope, provider.id, encrypt(input.key.trim(), scope), region || null, plan.id]);
}
export async function companyAccess(user: User): Promise<boolean> {
  return isAdmin(user) || Boolean(await getDb().get('SELECT 1 FROM company_access WHERE user_id=?', [user.id]));
}
export async function requireTranslationAccess(config: Config, user: User) {
  if (config.demo || await credentialInfo(user.id) || await companyAccess(user)) return;
  throw new AuthError(403, 'Add your own translation key in Account, or ask an administrator for company usage.');
}
export async function accountBackend(config: Config, user: User, quota: QuotaStore) {
  if (user.disabled) throw new AuthError(403, 'This account is disabled.');
  if (config.demo) return createBackend('identity');
  await requireTranslationAccess(config, user);
  const personal = await getDb().get<Stored>('SELECT * FROM provider_credentials WHERE scope=?', [user.id]);
  if (!personal && !await companyAccess(user)) throw new AuthError(403, 'Company usage is not enabled.');
  const row = personal ?? await getDb().get<Stored>("SELECT * FROM provider_credentials WHERE scope='platform'");
  if (!row) {
    if (!process.env.MS_TRANSLATOR_KEY?.trim() && process.env.GOOGLE_CLOUD_API_KEY?.trim()) {
      return providerById('google-cloud')!.create({ key: process.env.GOOGLE_CLOUD_API_KEY.trim(), region: null, limit: 500_000 }, { quota });
    }
    return createBackend('composite', { quota });
  }
  const provider = providerById(row.provider)!;
  const scoped: QuotaStore = {
    getUsage: (p, m) => quota.getUsage(row.scope === 'platform' ? p : `${row.scope}:${p}`, m),
    addUsage: (p, m, n) => quota.addUsage(row.scope === 'platform' ? p : `${row.scope}:${p}`, m, n),
    reserveUsage: (p, m, n, limit) => quota.reserveUsage!(row.scope === 'platform' ? p : `${row.scope}:${p}`, m, n, limit),
  };
  return provider.create({ key: decrypt(row.secret, row.scope), region: row.region, limit: provider.plans.find(p => p.id === row.plan)!.characters }, { quota: scoped });
}
