import { randomBytes, randomUUID } from 'crypto';
import { getDb } from './db.js';
import { hashPassword, passwordProblem, verifyPassword } from './passwords.js';
import type { Config } from './config.js';
import type { User, Session, MagicToken } from './types.js';

const TOKEN_EXPIRY_MINUTES = 15;
const SESSION_EXPIRY_DAYS = 30;

/**
 * Expiries are written as JS ISO-8601 ("2026-09-22T15:01:49.814Z"), so they must also be compared
 * against an ISO-8601 string. SQLite's own `datetime('now')` renders "2026-09-22 15:01:49", and
 * because ' ' sorts below 'T' the lexical comparison treats every stored expiry as still in the
 * future — expired tokens and sessions would all validate.
 */
const nowIso = (): string => new Date().toISOString();

export const normalizeEmail = (value: unknown): string => (typeof value === 'string' ? value.trim().toLowerCase() : '');
export const isEmail = (email: string): boolean => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

/** A failure with a message that is for the person and a status for the protocol. */
export class AuthError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'AuthError';
  }
}

/** Counts failures by key within a window; the oldest are forgotten. */
export class Throttle {
  private seen = new Map<string, number[]>();
  constructor(private limit: number, private windowMs: number) {}
  private recent(key: string): number[] {
    const now = Date.now();
    const kept = (this.seen.get(key) ?? []).filter((time) => now - time < this.windowMs);
    if (kept.length) this.seen.set(key, kept);
    else this.seen.delete(key);
    return kept;
  }
  blocked(key: string): boolean { return this.recent(key).length >= this.limit; }
  fail(key: string): void { this.seen.set(key, [...this.recent(key), Date.now()]); }
  clear(key: string): void { this.seen.delete(key); }
}

export function isEmailAllowed(config: Config, email: string): boolean {
  return config.registration !== 'allowlist' || config.allowlist.has(normalizeEmail(email));
}

/** Creates an account if registration allows it. */
export async function signUp(config: Config, input: { email: unknown; password: unknown; code?: unknown }): Promise<User> {
  const email = normalizeEmail(input.email);
  if (!isEmail(email)) throw new AuthError(400, 'Enter a valid email address.');
  const problem = passwordProblem(input.password);
  if (problem) throw new AuthError(400, problem);
  if (config.registration === 'closed') throw new AuthError(403, 'New accounts are not being created on this server.');
  if (!isEmailAllowed(config, email)) throw new AuthError(403, 'This email address is not on the list of people who may create an account.');
  if (config.signupCode && input.code !== config.signupCode) throw new AuthError(403, 'The invitation code is not right.');
  const id = randomUUID();
  const created = await getDb().get<{ id: string }>(
    'INSERT INTO users (id,email,password_hash) VALUES (?,?,?) ON CONFLICT(email) DO NOTHING RETURNING id',
    [id, email, await hashPassword(input.password as string)],
  );
  if (!created) throw new AuthError(409, 'There is already an account with this email address. Sign in instead.');
  return (await getDb().get<User>('SELECT * FROM users WHERE id=?', [id]))!;
}

/** Checks a password. The same message for an unknown account as for a wrong password. */
export async function signIn(config: Config, input: { email: unknown; password: unknown }): Promise<User> {
  const email = normalizeEmail(input.email);
  const user = await getDb().get<User>('SELECT * FROM users WHERE email=?', [email]);
  const right = await verifyPassword(typeof input.password === 'string' ? input.password : '', user?.password_hash ?? null);
  if (!user || !right || user.disabled || !isEmailAllowed(config, email)) throw new AuthError(401, 'The email address or the password is not right.');
  return user;
}

export async function changePassword(user: User, input: { current?: unknown; password: unknown }): Promise<void> {
  const problem = passwordProblem(input.password);
  if (problem) throw new AuthError(400, problem);
  if (user.password_hash && !(await verifyPassword(typeof input.current === 'string' ? input.current : '', user.password_hash))) {
    throw new AuthError(403, 'The current password is not right.');
  }
  await getDb().run('UPDATE users SET password_hash=? WHERE id=?', [await hashPassword(input.password as string), user.id]);
}

/** Raised when three sign-in tokens already exist in the rolling fifteen-minute window. */
export class MagicLinkRateLimitError extends Error {
  constructor() {
    super('Too many sign-in requests. Try again in 15 minutes.');
    this.name = 'MagicLinkRateLimitError';
  }
}

/** Create an expiring token only if the email's atomic admission check succeeds. */
export async function createMagicToken(email: string): Promise<string> {
  const now = new Date();
  const token = randomBytes(32).toString('hex');
  const cutoff = new Date(now.getTime() - TOKEN_EXPIRY_MINUTES * 60 * 1000).toISOString();
  const expiresAt = new Date(now.getTime() + TOKEN_EXPIRY_MINUTES * 60 * 1000).toISOString();
  const inserted = await getDb().get<{ token: string }>(
    `INSERT INTO magic_tokens (id,email,token,created_at,expires_at)
     SELECT ?,?,?,?,? WHERE
       (SELECT count(*) FROM magic_tokens WHERE email=? AND julianday(created_at)>julianday(?)) < 3
     RETURNING token`,
    [randomUUID(), email, token, now.toISOString(), expiresAt, email, cutoff],
  );
  if (!inserted) throw new MagicLinkRateLimitError();
  return inserted.token;
}

/** Uses a token up and returns whose it was. Called when the person confirms, never by merely opening the link. */
export async function verifyMagicToken(config: Config, token: string): Promise<User | null> {
  const db = getDb();
  const magic = await db.get<MagicToken>('UPDATE magic_tokens SET used = 1 WHERE token = ? AND used = 0 AND expires_at > ? RETURNING *', [token, nowIso()]);
  if (!magic || !isEmailAllowed(config, magic.email)) return null;
  if (config.registration === 'closed' && !(await db.get('SELECT 1 FROM users WHERE email=?', [magic.email]))) return null;
  await db.run('INSERT OR IGNORE INTO users (id, email) VALUES (?, ?)', [randomUUID(), magic.email]);
  const user = await db.get<User>('SELECT * FROM users WHERE email = ?', [magic.email]);
  return user && !user.disabled ? user : null;
}

export async function createSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_EXPIRY_DAYS * 24 * 60 * 60 * 1000);
  await getDb().run('INSERT INTO sessions (id, user_id, token, expires_at) VALUES (?, ?, ?, ?)', [randomUUID(), userId, token, expiresAt.toISOString()]);
  return token;
}

export async function getSessionUser(config: Config, token: string): Promise<User | null> {
  const db = getDb();
  const session = await db.get<Session>('SELECT * FROM sessions WHERE token = ? AND expires_at > ?', [token, nowIso()]);
  if (!session) return null;
  const user = await db.get<User>('SELECT * FROM users WHERE id = ?', [session.user_id]);
  return user && !user.disabled && isEmailAllowed(config, user.email) ? user : null;
}

export async function deleteExpiredTokens(): Promise<void> {
  const now = nowIso();
  await getDb().run('DELETE FROM magic_tokens WHERE expires_at <= ?', [now]);
  await getDb().run('DELETE FROM sessions WHERE expires_at <= ?', [now]);
}
