import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cookieOf, json, signUp, startServer } from './support/server.js';

const post = (server: any, url: string, payload: unknown, cookie?: string) => server.app.inject({ method: 'POST', url, payload, headers: cookie ? { cookie } : {} });

test('anyone can create an account with a password and is signed in at once', async () => {
  const server = await startServer();
  try {
    const response = await post(server, '/api/auth/signup', { email: ' Ana@Example.com ', password: 'correct horse' });
    assert.equal(response.statusCode, 200);
    const header = String(response.headers['set-cookie']);
    assert.match(header, /HttpOnly/); assert.match(header, /SameSite=Lax/); assert.match(header, /Max-Age=2592000/);
    const session = json(await server.app.inject({ url: '/api/session', headers: { cookie: cookieOf(response) } }));
    assert.equal(session.user.email, 'ana@example.com');
    assert.equal(session.user.hasPassword, true);
    assert.deepEqual(session.formats.map((f: any) => f.id), ['docx', 'pptx', 'xlsx']);
    assert.equal(session.limits.retentionDays, 7);
    assert.equal(session.limits.maxUploadBytes, 100 * 1024 * 1024);
    assert.equal(json(await server.app.inject('/api/session')).user, null);
  } finally { await server.close(); }
});

test('sign-up refuses bad addresses, short passwords and addresses already used', async () => {
  const server = await startServer();
  try {
    assert.equal((await post(server, '/api/auth/signup', { email: 'nope', password: 'correct horse' })).statusCode, 400);
    const weak = await post(server, '/api/auth/signup', { email: 'a@b.co', password: 'short' });
    assert.equal(weak.statusCode, 400);
    assert.match(json(weak).error, /at least 8/);
    await signUp(server, 'a@b.co');
    const again = await post(server, '/api/auth/signup', { email: 'A@B.co', password: 'correct horse' });
    assert.equal(again.statusCode, 409);
    assert.match(json(again).error, /Sign in instead/);
  } finally { await server.close(); }
});

test('sign-in tells a wrong password from an unknown account in no way', async () => {
  const server = await startServer();
  try {
    await signUp(server, 'a@b.co', 'correct horse');
    const wrong = await post(server, '/api/auth/login', { email: 'a@b.co', password: 'wrong horse!' });
    const unknown = await post(server, '/api/auth/login', { email: 'who@b.co', password: 'wrong horse!' });
    assert.equal(wrong.statusCode, 401);
    assert.equal(wrong.body, unknown.body);
    assert.equal((await post(server, '/api/auth/login', { email: 'a@b.co', password: 'correct horse' })).statusCode, 200);
  } finally { await server.close(); }
});

test('guessing is stopped after a few failures', async () => {
  const server = await startServer();
  try {
    await signUp(server, 'a@b.co');
    for (let i = 0; i < 8; i++) assert.equal((await post(server, '/api/auth/login', { email: 'a@b.co', password: `wrong guess ${i}` })).statusCode, 401);
    const blocked = await post(server, '/api/auth/login', { email: 'a@b.co', password: 'correct horse' });
    assert.equal(blocked.statusCode, 429);
  } finally { await server.close(); }
});

test('registration can be closed, limited to a list, or require an invitation code', async () => {
  const closed = await startServer({ config: { registration: 'closed' } });
  try { assert.equal((await post(closed, '/api/auth/signup', { email: 'a@b.co', password: 'correct horse' })).statusCode, 403); } finally { await closed.close(); }
  const listed = await startServer({ config: { registration: 'allowlist', allowlist: new Set(['yes@b.co']) } });
  try {
    assert.equal((await post(listed, '/api/auth/signup', { email: 'no@b.co', password: 'correct horse' })).statusCode, 403);
    assert.equal((await post(listed, '/api/auth/signup', { email: 'YES@b.co', password: 'correct horse' })).statusCode, 200);
  } finally { await listed.close(); }
  const invited = await startServer({ config: { signupCode: 'otters' } });
  try {
    const refused = await post(invited, '/api/auth/signup', { email: 'a@b.co', password: 'correct horse' });
    assert.equal(refused.statusCode, 403);
    assert.match(json(refused).error, /invitation code/);
    assert.equal((await post(invited, '/api/auth/signup', { email: 'a@b.co', password: 'correct horse', code: 'otters' })).statusCode, 200);
  } finally { await invited.close(); }
});

test('a password can be changed with the current one, and logging out ends the session', async () => {
  const server = await startServer();
  try {
    const cookie = await signUp(server, 'a@b.co', 'correct horse');
    assert.equal((await post(server, '/api/auth/password', { current: 'not it at all', password: 'another horse' }, cookie)).statusCode, 403);
    assert.equal((await post(server, '/api/auth/password', { current: 'correct horse', password: 'another horse' }, cookie)).statusCode, 200);
    assert.equal((await post(server, '/api/auth/login', { email: 'a@b.co', password: 'correct horse' })).statusCode, 401);
    assert.equal((await post(server, '/api/auth/login', { email: 'a@b.co', password: 'another horse' })).statusCode, 200);
    await post(server, '/api/auth/logout', {}, cookie);
    assert.equal(json(await server.app.inject({ url: '/api/session', headers: { cookie } })).user, null);
  } finally { await server.close(); }
});

test('sign-in links exist only where mail can be sent, and opening one does not use it up', async () => {
  const plain = await startServer();
  try { assert.equal((await post(plain, '/api/auth/request', { email: 'a@b.co' })).statusCode, 404); } finally { await plain.close(); }
  const links: string[] = [];
  const server = await startServer({ sendMagicLink: async (_email, link) => { links.push(link); } });
  try {
    assert.equal(json(await server.app.inject('/api/session')).emailLinks, true);
    assert.equal((await post(server, '/api/auth/request', { email: 'Ana@Example.com' })).statusCode, 200);
    const url = new URL(links[0]);
    assert.equal(url.pathname, '/signin');
    // A mail scanner opening the link changes nothing.
    await server.app.inject(url.pathname + url.search);
    const token = url.searchParams.get('token');
    const results = await Promise.all([post(server, '/api/auth/verify', { token }), post(server, '/api/auth/verify', { token })]);
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 401]);
  } finally { await server.close(); }
});

test('a request from another site cannot change anything', async () => {
  const server = await startServer();
  try {
    const response = await server.app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email: 'a@b.co', password: 'correct horse' }, headers: { origin: 'https://evil.example' } });
    assert.equal(response.statusCode, 403);
  } finally { await server.close(); }
});
