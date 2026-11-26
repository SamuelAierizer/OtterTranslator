/** A server in a temporary directory, and what tests do with it: sign up, upload, wait. */
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { InjectOptions } from 'fastify';
import { buildServer, type OtterServer, type ServerOptions } from '../../src/server/index.js';

export async function startServer(options: ServerOptions = {}): Promise<OtterServer & { dir: string }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'otter-http-'));
  process.env.DB_PATH = path.join(dir, 'app.db');
  const server = await buildServer({ logger: false, ...options, config: { outputDir: path.join(dir, 'files'), demo: true, ...options.config } });
  return Object.assign(server, { dir });
}

export const json = (response: { body: string }): any => JSON.parse(response.body);
export const cookieOf = (response: { headers: Record<string, unknown> }): string => String(response.headers['set-cookie']).split(';')[0];

export async function signUp(server: OtterServer, email = 'ana@example.com', password = 'correct horse'): Promise<string> {
  const response = await server.app.inject({ method: 'POST', url: '/api/auth/signup', payload: { email, password } });
  if (response.statusCode !== 200) throw new Error(`Sign-up failed: ${response.body}`);
  return cookieOf(response);
}

export function multipart(buffer: Buffer, filename = 'sample.docx', fields: Record<string, string> = { from: 'en', to: 'ro' }): InjectOptions {
  const field = (name: string, value: string): Buffer => Buffer.from(`--otter\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
  const file = Buffer.concat([Buffer.from(`--otter\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`), buffer, Buffer.from('\r\n')]);
  return { payload: Buffer.concat([file, ...Object.entries(fields).map(([name, value]) => field(name, value)), Buffer.from('--otter--\r\n')]), headers: { 'content-type': 'multipart/form-data; boundary=otter' } };
}

export const upload = (server: OtterServer, cookie: string, buffer: Buffer, filename?: string, fields?: Record<string, string>) => {
  const { payload, headers } = multipart(buffer, filename, fields);
  return server.app.inject({ method: 'POST', url: '/api/upload', payload, headers: { ...headers, cookie } });
};

/** Waits until a document is no longer queued or running. */
export async function finished(server: OtterServer, cookie: string, id: string, timeoutMs = 15000): Promise<any> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const job = json(await server.app.inject({ url: `/api/jobs/${id}`, headers: { cookie } }));
    if (!['queued', 'running'].includes(job.status)) return job;
    if (Date.now() > until) throw new Error(`Not finished: ${JSON.stringify(job)}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
