import { isAdmin, credentialInfo, saveCredential, companyAccess, requireTranslationAccess } from './credentials.js';
import { PROVIDERS } from '../engine/backends/providers.js';
import Fastify, { LogController, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import multipart from '@fastify/multipart';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import nodemailer from 'nodemailer';
import { promises as fs, createReadStream, createWriteStream, existsSync } from 'fs';
import { pipeline } from 'stream/promises';
import path from 'path';
import { randomUUID } from 'crypto';
import { availableFormats, formatById, type FormatId } from '../engine/formats/index.js';
import { initDb, getDb, closeDb } from './db.js';
import { SqliteQuotaStore } from './quota.js';
import { JobQueue } from './queue.js';
import { loadConfig, type Config } from './config.js';
import {
  AuthError, Throttle, changePassword, createMagicToken, createSession, deleteExpiredTokens, getSessionUser, isEmail,
  isEmailAllowed, MagicLinkRateLimitError, normalizeEmail, signIn, signUp, verifyMagicToken,
} from './auth.js';
import { validateUpload } from './guards.js';
import { purgeExpiredOutputs, removeJob } from './retention.js';
import { Workspace, WorkspaceError, filesOf } from './workspace.js';
import { usageOf } from './usage.js';
import { currentMonth } from '../engine/quota.js';
import { MS_MONTHLY_CHAR_LIMIT } from '../engine/backends/ms-translator.js';
import { KnowledgeError, addTerm, createGlossary, exportTable, importTable, listGlossaries, listRemembered, removeGlossary, removeRemembered, removeTerm, termsOf } from './knowledge.js';
import { formatCapabilities } from '../engine/formats/index.js';
import { LifecycleError, type LifecycleAdapter } from './lifecycle.js';
import { Previews } from './preview.js';
import { findLibreOffice, libreOfficeRenderer, type PreviewRenderer } from './preview-renderer.js';
import type { Job, User } from './types.js';

/** Server dependencies and worker/logging switches, primarily for isolated tests. */
export interface ServerOptions {
  previewRenderer?: PreviewRenderer;
  translate?: typeof import('../engine/index.js').translateDocument;
  lifecycleAdapters?: Record<string, LifecycleAdapter>;
  sendMagicLink?: (email: string, link: string) => Promise<void>;
  worker?: boolean;
  logger?: boolean;
  config?: Partial<Config>;
  /** Where the built web app is; without it, only the API is served. */
  webRoot?: string;
}

/** Initialized server resources; close releases the SQLite connection owned by this instance. */
export interface OtterServer {
  app: FastifyInstance;
  jobQueue: JobQueue;
  quotaStore: SqliteQuotaStore;
  workspace: Workspace;
  previews: Previews;
  config: Config;
  close: () => Promise<void>;
}

const NOT_SIGNED_IN = 'Please sign in again.';
const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

const publicJob = (job: Job) => ({
  id: job.id, budget: null, status: job.status, stage: job.stage, progress: job.progress, retained_blocks: job.retained_blocks,
  issues: job.issues, original_name: job.original_name, format: job.format, from_lang: job.from_lang, to_lang: job.to_lang,
  error_message: job.error_message, created_at: job.created_at, expires_at: job.expires_at, size: job.size,
  revision: job.revision, published_revision: job.published_revision, review_state: job.review_state, source_format: job.source_format, working_format: job.working_format, source_version: job.source_version, converter: job.converter, converter_version: job.converter_version, source_revision: job.source_revision, translation_revision: job.translation_revision, corrections: job.corrections, updating: Boolean(job.updating), completed_at: job.completed_at,
});

/** A name for a download that every system accepts: the original name with the target language. */
export function downloadName(job: Pick<Job, 'original_name' | 'to_lang' | 'format'>): string {
  const extension = `.${job.format}`;
  // eslint-disable-next-line no-control-regex -- Reject control characters in Office and download names.
  const base = job.original_name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 120) || 'document';
  if (job.format === 'idml') {
    const language = job.to_lang.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'unknown';
    return `${base}_translated_${language}${extension}`;
  }
  return `${base}-${job.to_lang}${extension}`;
}

/**
 * Initialize SQLite, routes, retention maintenance and the translation workers.
 * Does not listen. The caller owns this instance and must await close() to stop
 * maintenance, abort/drain translation work and release mail/SQLite resources.
 */
export async function buildServer(options: ServerOptions = {}): Promise<OtterServer> {
  const config: Config = { ...loadConfig(), ...options.config };
  const executable = config.preview && !options.previewRenderer ? await findLibreOffice() : null;
  const renderer = config.preview ? options.previewRenderer ?? (executable ? libreOfficeRenderer(executable) : null) : null;
  config.preview = Boolean(renderer);
  const previews = new Previews(config, renderer);
  if (process.env.NODE_ENV === 'production' && !config.https) throw new Error('Production ORIGIN must use HTTPS');
  await fs.mkdir(config.outputDir, { recursive: true });
  await initDb();
  const app = Fastify({
    logger: options.logger ?? true,
    bodyLimit: 1024 * 1024,
    trustProxy: config.trustProxy,
    logController: new LogController({ disableRequestLogging: true }),
  });
  const quotaStore = new SqliteQuotaStore();
  const workspace = new Workspace(config, options.lifecycleAdapters);
  const jobQueue = new JobQueue(config, quotaStore, workspace, options.translate);
  const smtp = config.emailLinks ? nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    requireTLS: process.env.SMTP_REQUIRE_TLS !== 'false',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  }) : null;
  const send = options.sendMagicLink ?? (async (email: string, link: string): Promise<void> => {
    if (!smtp) throw new Error('SMTP_HOST and SMTP_FROM are required');
    await smtp.sendMail({
      from: process.env.SMTP_FROM, to: email, subject: 'Sign in to OtterTranslator',
      text: `Open this link and press Continue to sign in (it expires in 15 minutes):\n${link}\n\nIf you did not request this, ignore this email.`,
    });
  });
  const emailLinks = config.emailLinks || Boolean(options.sendMagicLink);
  const attempts = new Throttle(8, 15 * 60 * 1000);

  await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 1, fields: 8, parts: 12, fieldSize: 2048 } });
  await app.register(cookie);
  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | void> => {
    reply.header('Referrer-Policy', 'no-referrer').header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    // Another site cannot make a browser change things here.
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin && req.headers.origin !== config.origin) {
      return reply.code(403).send({ error: 'Origin not allowed' });
    }
  });
  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, _req, reply) => {
    if (error instanceof AuthError || error instanceof WorkspaceError || error instanceof LifecycleError || error instanceof KnowledgeError) return reply.code(error.status).send({ error: error.message });
    if (error.code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ error: `This file is larger than ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB, which is the most this server accepts.` });
    if (error.statusCode && error.statusCode < 500) return reply.code(error.statusCode).send({ error: error.statusCode === 429 ? 'Too many requests. Try again later.' : 'The request could not be understood.' });
    app.log.error(error);
    return reply.code(500).send({ error: 'Something went wrong on the server. Please try again.' });
  });

  const userFor = async (req: FastifyRequest): Promise<User | null> => (req.cookies.session ? getSessionUser(config, req.cookies.session) : null);
  const need = async (req: FastifyRequest): Promise<User> => {
    const user = await userFor(req);
    if (!user) throw new AuthError(401, NOT_SIGNED_IN);
    return user;
  };
  const startSession = async (reply: FastifyReply, user: User): Promise<void> => {
    reply.setCookie('session', await createSession(user.id), { path: '/', httpOnly: true, secure: config.https, sameSite: 'lax', maxAge: 30 * 86400 });
  };
  const own = async (req: FastifyRequest<{ Params: { id: string } }>, user: User): Promise<Job> => {
    const job = await getDb().get<Job>('SELECT * FROM jobs WHERE id=? AND user_id=? AND expires_at>?', [req.params.id, user.id, new Date().toISOString()]);
    if (!job || job.deleting) throw new WorkspaceError(404, 'This document was not found. It may have been deleted, or its time here has ended.');
    return job;
  };

  app.get('/healthz', async () => { await getDb().get('SELECT 1'); return { status: 'ok' }; });

  app.get('/api/session', async (req) => {
    const user = await userFor(req);
    return {
      user: user ? { email: user.email, createdAt: user.created_at, hasPassword: Boolean(user.password_hash), needsCurrentPassword: Boolean(user.password_hash), admin: isAdmin(user) } : null,
      registration: config.registration, signupCode: Boolean(config.signupCode), emailLinks, demo: config.demo, preview: config.preview,
      nativeInDesign: { available: false, qualified: false, reason: 'Licensed native integration has not passed qualification.' },
      capabilities: formatCapabilities(config.experimentalIdml, config.preview),
      formats: availableFormats(config.experimentalIdml).map(({ id, extension, name, program, experimental }) => ({ id, extension, name, program, experimental })),
      limits: { maxUploadBytes: config.maxUploadBytes, uploadsPerDay: config.uploadsPerDay, activeJobs: config.activeJobsPerUser, retentionDays: config.retentionDays },
    };
  });

  // --- Accounts
  const guarded = async (req: FastifyRequest, email: string, action: () => Promise<User>): Promise<User> => {
    const key = `${req.ip}|${email}`;
    if (attempts.blocked(key) || attempts.blocked(req.ip)) throw new AuthError(429, 'Too many attempts. Try again in a few minutes.');
    try {
      const user = await action();
      attempts.clear(key);
      return user;
    } catch (error) {
      if (error instanceof AuthError && error.status !== 409) { attempts.fail(key); attempts.fail(req.ip); }
      throw error;
    }
  };
  type Credentials = { Body: { email?: unknown; password?: unknown; code?: unknown } };
  app.post<Credentials>('/api/auth/signup', async (req, reply) => {
    const user = await guarded(req, normalizeEmail(req.body?.email), () => signUp(config, { email: req.body?.email, password: req.body?.password, code: req.body?.code }));
    await startSession(reply, user);
    return { status: 'ok' };
  });
  app.post<Credentials>('/api/auth/login', async (req, reply) => {
    const user = await guarded(req, normalizeEmail(req.body?.email), () => signIn(config, { email: req.body?.email, password: req.body?.password }));
    await startSession(reply, user);
    return { status: 'ok' };
  });
  app.post('/api/auth/logout', async (req, reply) => {
    await getDb().run('DELETE FROM sessions WHERE token=?', [req.cookies.session || '']);
    reply.clearCookie('session', { path: '/' });
    return { status: 'ok' };
  });
  app.post<{ Body: { current?: unknown; password?: unknown } }>('/api/auth/password', async (req) => {
    await changePassword(await need(req), { current: req.body?.current, password: req.body?.password });
    return { status: 'ok' };
  });
  app.post<{ Body: { email?: unknown } }>('/api/auth/request', async (req, reply) => {
    if (!emailLinks) return reply.code(404).send({ error: 'Sign-in links are not available on this server.' });
    const email = normalizeEmail(req.body?.email);
    if (!isEmail(email)) return reply.code(400).send({ error: 'Enter a valid email address.' });
    if (isEmailAllowed(config, email) && config.registration !== 'closed') {
      let token: string;
      try { token = await createMagicToken(email); } catch (error) {
        if (error instanceof MagicLinkRateLimitError) return reply.code(429).send({ error: error.message });
        throw error;
      }
      try { await send(email, `${config.origin}/signin?token=${token}`); } catch {
        await getDb().run('DELETE FROM magic_tokens WHERE token=?', [token]);
        return reply.code(503).send({ error: 'Email delivery is not working. Sign in with a password instead.' });
      }
    }
    return { message: 'If a link can be sent to this address, it is on its way.' };
  });
  app.post<{ Body: { token?: unknown } }>('/api/auth/verify', async (req, reply) => {
    const user = typeof req.body?.token === 'string' ? await verifyMagicToken(config, req.body.token) : null;
    if (!user) throw new AuthError(401, 'This sign-in link has expired or was already used. Ask for a new one.');
    await startSession(reply, user);
    return { status: 'ok' };
  });
  app.delete<{ Body: { password?: unknown } }>('/api/account', async (req, reply) => {
    const user = await need(req);
    if (user.password_hash) await signIn(config, { email: user.email, password: req.body?.password });
    for (const job of await getDb().all<Job>('SELECT * FROM jobs WHERE user_id=?', [user.id])) {
      await removeJob(config.outputDir, job);
    }
    await getDb().run('DELETE FROM users WHERE id=?', [user.id]);
    reply.clearCookie('session', { path: '/' });
    return { status: 'ok' };
  });

  app.get('/api/credentials', async (req) => {
    const user = await need(req);
    return { personal: await credentialInfo(user.id), companyAccess: await companyAccess(user), providers: PROVIDERS.map(({ id, name, region, plans }) => ({ id, name, region, plans })) };
  });
  app.put<{ Body: { provider?: unknown; key?: unknown; region?: unknown; plan?: unknown } }>('/api/credentials', async (req) => {
    await saveCredential((await need(req)).id, req.body ?? {});
    return { status: 'ok' };
  });
  app.delete('/api/credentials', async (req) => {
    await getDb().run('DELETE FROM provider_credentials WHERE scope=?', [(await need(req)).id]);
    return { status: 'ok' };
  });
  const admin = async (req: FastifyRequest) => {
    if (!isAdmin(await need(req))) throw new AuthError(403, 'Administrator access required.');
  };
  app.get('/api/admin/providers', async (req) => {
    await admin(req);
    return { credential: await credentialInfo('platform'), environmentProviders: PROVIDERS.filter(p => process.env[p.setting]?.trim()).map(p => p.name), users: await getDb().all('SELECT id,email,EXISTS(SELECT 1 FROM company_access WHERE user_id=users.id) AS allowed FROM users ORDER BY email') };
  });
  app.put<{ Body: { provider?: unknown; key?: unknown; region?: unknown; plan?: unknown } }>('/api/admin/providers', async (req) => {
    await admin(req);
    await saveCredential('platform', req.body ?? {});
    return { status: 'ok' };
  });
  app.delete('/api/admin/providers', async (req) => {
    await admin(req);
    await getDb().run("DELETE FROM provider_credentials WHERE scope='platform'");
    return { status: 'ok' };
  });
  app.put<{ Params: { id: string }; Body: { allowed?: unknown } }>('/api/admin/users/:id/company-access', async (req) => {
    await admin(req);
    if (typeof req.body?.allowed !== 'boolean') throw new AuthError(400, 'Specify whether company usage is allowed.');
    if (!await getDb().get('SELECT 1 FROM users WHERE id=?', [req.params.id])) throw new AuthError(404, 'Account not found.');
    if (req.body.allowed) await getDb().run('INSERT OR IGNORE INTO company_access(user_id) VALUES(?)', [req.params.id]);
    else await getDb().run('DELETE FROM company_access WHERE user_id=?', [req.params.id]);
    return { status: 'ok' };
  });

  // --- Documents
  app.post('/api/upload', async (req, reply) => {
    const user = await need(req);
    await requireTranslationAccess(config, user);
    const id = randomUUID();
    const temporary = path.join(config.outputDir, `${id}-input.upload.tmp`);
    let input: string | undefined;
    try {
      const fields: Record<string, string> = {};
      let name: string | undefined;
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          if (part.fieldname !== 'file' || name) throw new Error('Choose one file.');
          name = path.basename(part.filename).slice(0, 200);
          await pipeline(part.file, createWriteStream(temporary));
          if (part.file.truncated) throw new AuthError(413, `This file is larger than ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB, which is the most this server accepts.`);
        } else if (typeof part.value === 'string' && !(part.fieldname in fields)) {
          fields[part.fieldname] = part.value;
        }
      }
      if (!name) throw new Error('Choose a file to translate.');
      if (![fields.from, fields.to].every((value) => value && LANGUAGE.test(value)) || fields.from === fields.to) throw new Error('Choose different source and target languages.');
      const chosen = fields.glossaries ? fields.glossaries.split(',').filter(Boolean) : null;
      if (chosen) {
        const mine = new Set((await listGlossaries(user.id)).map((glossary) => glossary.id));
        if (!chosen.every((item) => mine.has(item))) throw new Error('One of the word lists was not found.');
      }
      const buffer = await fs.readFile(temporary);
      const format = validateUpload(buffer, name, config.experimentalIdml);
      const filename = `${id}-input${format.extension}`;
      input = path.join(config.outputDir, filename);
      await fs.rename(temporary, input);
      const now = new Date();
      // One conditional INSERT makes concurrent admissions atomic on our one SQLite writer.
      const inserted = await getDb().get<{ id: string }>(
        `INSERT INTO jobs (id,user_id,input_filename,from_lang,to_lang,original_name,format,size,created_at,expires_at,glossaries)
         SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM jobs WHERE user_id=? AND status IN ('queued','running')) < ?
         AND (SELECT count(*) FROM jobs WHERE user_id=? AND julianday(created_at)>julianday('now','-1 day')) < ?
         AND (SELECT count(*) FROM jobs WHERE status IN ('queued','running')) < ? RETURNING id`,
        [id, user.id, filename, fields.from, fields.to, name, format.id, buffer.length, now.toISOString(), new Date(now.getTime() + config.retentionDays * 86400_000).toISOString(), chosen ? JSON.stringify(chosen) : null,
          user.id, config.activeJobsPerUser, user.id, config.uploadsPerDay, config.queuedJobsTotal],
      );
      if (!inserted) {
        await fs.unlink(input);
        return reply.code(429).send({ error: `Limit reached: ${config.activeJobsPerUser} documents at a time, ${config.uploadsPerDay} uploads a day, or the server's queue is full. Try later, or delete a finished document to free a place.` });
      }
      await getDb().run('UPDATE jobs SET source_format=?,working_format=? WHERE id=?', [format.id, format.id, id]);
      await getDb().run("INSERT INTO artifacts (id,job_id,kind,format,mime,revision,path,size,state) VALUES (?,?,?,?,?,0,?,?,'published')", [randomUUID(), id, 'source', format.id, format.mimeType, filename, buffer.length]);
      jobQueue.notify();
      return reply.code(202).send({ id, status: 'queued' });
    } catch (error) {
      await Promise.all([temporary, input].filter((file): file is string => Boolean(file)).map((file) => fs.unlink(file).catch((): void => {})));
      if (error instanceof AuthError) throw error;
      const { code } = error as { code?: string };
      if (code === 'FST_REQ_FILE_TOO_LARGE' || code === 'FST_PARTS_LIMIT' || code === 'FST_FILES_LIMIT') throw error;
      return reply.code(400).send({ error: error instanceof Error ? error.message : 'The upload failed.' });
    }
  });

  type ById = { Params: { id: string } };
  app.get('/api/jobs', async (req) => {
    const user = await need(req);
    return (await getDb().all<Job>('SELECT * FROM jobs WHERE user_id=? AND expires_at>? ORDER BY created_at DESC LIMIT 100', [user.id, new Date().toISOString()])).map(publicJob);
  });
  app.get<ById>('/api/jobs/:id', async (req) => publicJob(await own(req, await need(req))));
  app.delete<ById>('/api/jobs/:id', async (req) => {
    const job = await own(req, await need(req));
    await removeJob(config.outputDir, job);
    return { status: 'ok' };
  });
  app.post<ById>('/api/jobs/:id/retry', async (req) => {
    const user = await need(req);
    const job = await own(req, user);
    if (job.stage === 'export_failed' && job.status === 'done') { workspace.rebuild(job.id); return { status: 'done' }; }
    if (!job.checkpoint) await requireTranslationAccess(config, user);
    if (!job.checkpoint && !availableFormats(config.experimentalIdml).some(format => format.id === job.format)) throw new WorkspaceError(400, 'Experimental IDML translation is disabled on this server.');
    if (!['failed', 'blocked', 'quota_exhausted'].includes(job.status)) throw new WorkspaceError(409, 'Only a document that failed can be tried again.');
    await getDb().run("UPDATE jobs SET status='queued', stage='queued', progress=0, error_message=NULL, completed_at=NULL WHERE id=?", [job.id]);
    jobQueue.notify();
    return { status: 'queued' };
  });
  app.post<ById & { Body: { glossaries?: unknown } }>('/api/jobs/:id/again', async (req, reply) => {
    const user = await need(req);
    await requireTranslationAccess(config, user);
    const job = await own(req, user);
    if (!availableFormats(config.experimentalIdml).some(format => format.id === job.format)) throw new WorkspaceError(400, 'Experimental IDML translation is disabled on this server.');
    const mine = new Set((await listGlossaries(user.id)).map((glossary) => glossary.id));
    const given = req.body?.glossaries;
    if (given !== undefined && (!Array.isArray(given) || !given.every((item) => typeof item === 'string' && mine.has(item)))) throw new WorkspaceError(400, 'One of the word lists was not found.');
    const chosen = Array.isArray(given) ? JSON.stringify(given) : job.glossaries;
    const id = randomUUID();
    const filename = `${id}-input${formatById(job.format as FormatId).extension}`;
    await fs.copyFile(filesOf(config, job).input, path.join(config.outputDir, filename));
    const now = new Date();
    const inserted = await getDb().get<{ id: string }>(
      `INSERT INTO jobs (id,user_id,input_filename,from_lang,to_lang,original_name,format,size,created_at,expires_at,glossaries)
       SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM jobs WHERE user_id=? AND status IN ('queued','running')) < ? RETURNING id`,
      [id, user.id, filename, job.from_lang, job.to_lang, job.original_name, job.format, job.size, now.toISOString(), new Date(now.getTime() + config.retentionDays * 86400_000).toISOString(), chosen, user.id, config.activeJobsPerUser],
    );
    if (!inserted) {
      await fs.unlink(path.join(config.outputDir, filename));
      return reply.code(429).send({ error: 'Wait until a document that is being translated is done.' });
    }
    jobQueue.notify();
    return reply.code(202).send({ id });
  });
  app.post<ById>('/api/jobs/:id/recheck', async (req) => {
    const job = await own(req, await need(req));
    if (job.status !== 'done') throw new WorkspaceError(409, 'The document is not ready.');
    await workspace.setRemedies(job, [], false);
    return { status: 'ok' };
  });
  app.post<ById & { Body: { targets?: unknown; apply?: unknown } }>('/api/jobs/:id/remedies', async (req) => {
    const job = await own(req, await need(req));
    const { targets, apply } = req.body ?? {};
    if (job.status !== 'done' || !Array.isArray(targets) || !targets.every((item) => typeof item === 'string') || typeof apply !== 'boolean') throw new WorkspaceError(400, 'The request does not fit this document.');
    await workspace.setRemedies(job, targets as string[], apply, (req.body as { revision?: unknown }).revision);
    return { status: 'ok' };
  });
  app.post<ById & { Body: { key?: unknown; checked?: unknown } }>('/api/jobs/:id/checks', async (req) => {
    const job = await own(req, await need(req));
    const { key, checked } = req.body ?? {};
    if (typeof key !== 'string' || typeof checked !== 'boolean') throw new WorkspaceError(400, 'The request does not fit this document.');
    await workspace.setChecked(job, key, checked, (req.body as { revision?: unknown }).revision);
    return { status: 'ok' };
  });
  app.get<ById>('/api/jobs/:id/report', async (req) => {
    const report = await workspace.report(await own(req, await need(req)));
    if (!report) throw new WorkspaceError(404, 'There is no report for this document.');
    return report;
  });
  app.get<ById & { Querystring: { since?: string } }>('/api/jobs/:id/paragraphs', async (req) => {
    const job = await own(req, await need(req));
    const log = await workspace.log(job);
    if (!log) return { rev: 0, total: 0, translated: 0, reading: job.status === 'queued' || job.status === 'running', paragraphs: [] };
    return log.since(Number(req.query.since) || 0, workspace.anchor(job));
  });
  type Paragraph = ById & { Params: { id: string; position: string } };
  app.get<Paragraph>('/api/jobs/:id/paragraphs/:position', async (req) => workspace.opened(await own(req, await need(req)), Number(req.params.position)));
  app.put<Paragraph & { Body: { segments?: Array<string | null>; everywhere?: boolean; remember?: boolean } }>('/api/jobs/:id/paragraphs/:position', async (req) =>
    workspace.correct(await own(req, await need(req)), Number(req.params.position), req.body?.segments as Array<string | null>, req.body?.everywhere === true, (req.body as { revision?: unknown })?.revision, req.body?.remember === true));
  app.delete<Paragraph & { Body: { revision?: unknown } }>('/api/jobs/:id/paragraphs/:position/edit', async (req) => workspace.undo(await own(req, await need(req)), Number(req.params.position), req.body?.revision));
  app.get<ById>('/api/jobs/:id/preview', async (req) => previews.status(await own(req, await need(req))));
  app.post<ById>('/api/jobs/:id/preview', async (req) => previews.status(await own(req, await need(req)), true));
  app.get<{ Params: { id: string; side: string } }>('/api/jobs/:id/preview/:side', async (req, reply) => {
    const job = await own(req, await need(req));
    const side = req.params.side === 'source.pdf' ? 'source' : req.params.side === 'result.pdf' ? 'result' : null;
    if (!side) throw new WorkspaceError(404, 'These pages do not exist.');
    const status = await previews.status(job);
    if (status[side] !== 'ready') throw new WorkspaceError(404, 'These pages are not ready.');
    return reply.type('application/pdf').header('Cache-Control', 'private, no-store')
      .send(createReadStream(await previews.file(job, side)));
  });

  app.get<ById>('/api/download/:id', async (req, reply) => {
    const job = await own(req, await need(req));
    const artifact = await getDb().get<import('./lifecycle.js').Artifact>("SELECT * FROM artifacts WHERE job_id=? AND kind='primary' AND revision=?", [job.id, job.published_revision]);
    const file = artifact ? path.join(config.outputDir, artifact.path) : job.status === 'done' ? filesOf(config, job).output : null;
    if (!file || !existsSync(file)) throw new WorkspaceError(404, 'The file is not available.');
    const name = downloadName({ ...job, format: artifact?.format ?? job.format });
    return reply.type(artifact?.mime ?? formatById(job.format as FormatId).mimeType)
      .header('Content-Disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .send(createReadStream(file));
  });

  app.get<ById>('/api/jobs/:id/artifacts', async req => {
    const job = await own(req, await need(req));
    return (await workspace.lifecycle.artifacts(job)).map(({ path: _path, job_id: _job, ...artifact }) => ({ ...artifact, download: `/api/jobs/${job.id}/artifacts/${artifact.id}` }));
  });
  app.get<{ Params: { id: string; artifact: string } }>('/api/jobs/:id/artifacts/:artifact', async (req, reply) => {
    const job = await own(req, await need(req));
    const artifact = (await workspace.lifecycle.artifacts(job)).find(item => item.id === req.params.artifact);
    if (!artifact) throw new WorkspaceError(404, 'This artifact does not exist.');
    const name = artifact.format === 'idml' && artifact.kind !== 'source' && artifact.kind !== 'working-source'
      ? downloadName({ ...job, format: 'idml' }).replace(/\.idml$/, `_r${artifact.revision}.idml`)
      : `${artifact.kind}-r${artifact.revision}.${artifact.format}`;
    return reply.type(artifact.mime).header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`)
      .send(createReadStream(path.join(config.outputDir, artifact.path)));
  });

  app.get('/api/usage', async (req) => {
    const user = await need(req);
    const personal = await credentialInfo(user.id);
    const platform = await credentialInfo('platform');
    const provider = platform && PROVIDERS.find(p => p.id === platform.provider);
    const limit = provider?.plans.find(p => p.id === platform?.plan)?.characters;
    const shared = !config.demo && !personal && await companyAccess(user);
    return usageOf(config, user.id, shared && limit !== null ? {
      limit: limit ?? MS_MONTHLY_CHAR_LIMIT,
      used: () => quotaStore.getUsage(platform?.provider ?? 'microsoft-translator', currentMonth()),
    } : null);
  });

  // --- Word lists
  app.get('/api/glossaries', async (req) => listGlossaries((await need(req)).id));
  app.post<{ Body: { name?: unknown; from?: unknown; to?: unknown } }>('/api/glossaries', async (req, reply) => reply.code(201).send(await createGlossary((await need(req)).id, req.body ?? {})));
  app.delete<ById>('/api/glossaries/:id', async (req) => { await removeGlossary((await need(req)).id, req.params.id); return { status: 'ok' }; });
  app.get<ById>('/api/glossaries/:id/terms', async (req) => termsOf((await need(req)).id, req.params.id));
  app.post<ById & { Body: Record<string, unknown> }>('/api/glossaries/:id/terms', async (req, reply) => reply.code(201).send(await addTerm((await need(req)).id, req.params.id, req.body ?? {})));
  app.get('/api/remembered', async (req) => listRemembered((await need(req)).id));
  app.delete<ById>('/api/remembered/:id', async (req) => { await removeRemembered((await need(req)).id, req.params.id); return { status: 'ok' }; });
  app.delete<ById>('/api/terms/:id', async (req) => { await removeTerm((await need(req)).id, req.params.id); return { status: 'ok' }; });
  app.post<ById & { Body: { table?: unknown; workbook?: unknown } }>('/api/glossaries/:id/import', { bodyLimit: 7 * 1024 * 1024 }, async (req) => {
    const { table, workbook } = req.body ?? {};
    if (typeof workbook === 'string' && workbook.length <= 6 * 1024 * 1024 && /^[A-Za-z0-9+/]*={0,2}$/.test(workbook)) {
      return importTable((await need(req)).id, req.params.id, { workbook: Buffer.from(workbook, 'base64') });
    }
    if (typeof table !== 'string' || table.length > 5 * 1024 * 1024) throw new KnowledgeError(400, 'Choose a table of words to import.');
    return importTable((await need(req)).id, req.params.id, { table });
  });
  app.get<ById>('/api/glossaries/:id/export', async (req, reply) =>
    reply.type('text/csv; charset=utf-8').header('Content-Disposition', 'attachment; filename="words.csv"').send(await exportTable((await need(req)).id, req.params.id)));

  // --- The web app
  const webRoot = options.webRoot ?? path.join(process.cwd(), 'web', 'dist');
  if (existsSync(path.join(webRoot, 'index.html'))) {
    await app.register(fastifyStatic, { root: webRoot, wildcard: false, index: false, setHeaders: (res: any, file: string) => { if (/\/assets\//.test(file)) res.setHeader?.('Cache-Control', 'public, max-age=31536000, immutable'); } });
    const index = await fs.readFile(path.join(webRoot, 'index.html'), 'utf8');
    app.get('/*', async (req, reply) => {
      const { url } = req;
      if (url.startsWith('/api/') || /\.[a-z0-9]+$/i.test(url.split('?')[0])) return reply.code(404).send({ error: 'Not found' });
      return reply.type('text/html').header('Cache-Control', 'no-cache').send(index);
    });
  } else {
    app.get('/', async (_req, reply) => reply.type('text/plain').send('OtterTranslator API. The web app has not been built: run `npm run build`.'));
  }

  const reportCleanupError = (error: unknown): void => app.log.error(error, 'File retention cleanup failed');
  await purgeExpiredOutputs(config.outputDir, reportCleanupError);
  await workspace.lifecycle.maintenance();
  await deleteExpiredTokens();
  let maintenance = Promise.resolve();
  const timer = setInterval((): void => {
    maintenance = maintenance.then(async (): Promise<void> => {
      await purgeExpiredOutputs(config.outputDir, reportCleanupError);
      await workspace.lifecycle.maintenance();
      await deleteExpiredTokens();
    }).catch((error: unknown): void => app.log.error(error));
  }, 60000);
  timer.unref();
  if (options.worker !== false) await jobQueue.start();
  app.addHook('onClose', async (): Promise<void> => {
    clearInterval(timer);
    await jobQueue.stop();
    await workspace.idle();
    await previews.close();
    await maintenance;
    await workspace.lifecycle.maintenance();
    smtp?.close();
    await closeDb();
  });
  return { app, jobQueue, quotaStore, workspace, previews, config, close: (): Promise<void> => app.close() };
}
