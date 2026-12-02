/** Everything the server reads from its environment, in one place, with the defaults. */
import path from 'node:path';

export type Registration = 'open' | 'closed' | 'allowlist';

export interface Config {
  origin: string;
  https: boolean;
  registration: Registration;
  /** If set, people need it to create an account. */
  signupCode: string | null;
  allowlist: Set<string>;
  /** Whether sign-in links can be sent. */
  emailLinks: boolean;
  /** Translations are not real: text comes back as it went in. */
  demo: boolean;
  outputDir: string;
  retentionDays: number;
  maxUploadBytes: number;
  uploadsPerDay: number;
  activeJobsPerUser: number;
  queuedJobsTotal: number;
  /** Documents translated at the same time. */
  concurrency: number;
  /** Whether original and result can be shown as pages. */
  preview: boolean;
  experimentalIdml: boolean;
  trustProxy: string | boolean;
}

const number = (value: string | undefined, fallback: number): number => {
  const parsed = Number(value);
  return value?.trim() && Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const origin = new URL(env.ORIGIN || 'http://localhost:3000').origin;
  const registration = (env.REGISTRATION || 'open').trim().toLowerCase();
  if (!['open', 'closed', 'allowlist'].includes(registration)) throw new Error('REGISTRATION must be open, closed or allowlist');
  const hasKey = Boolean(env.MS_TRANSLATOR_KEY?.trim() || env.GOOGLE_CLOUD_API_KEY?.trim());
  return {
    origin,
    https: origin.startsWith('https://'),
    registration: registration as Registration,
    signupCode: env.SIGNUP_CODE?.trim() || null,
    allowlist: new Set((env.EMAIL_ALLOWLIST || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean)),
    emailLinks: Boolean(env.SMTP_HOST && env.SMTP_FROM),
    demo: env.DEMO === 'true' || (env.DEMO !== 'false' && !hasKey),
    outputDir: env.OUTPUT_DIR || path.join(path.dirname(env.DB_PATH || '/data/app.db'), 'outputs'),
    retentionDays: number(env.RETENTION_DAYS, 7),
    maxUploadBytes: Math.round(number(env.MAX_UPLOAD_MB, 100) * 1024 * 1024),
    uploadsPerDay: number(env.UPLOADS_PER_DAY, 10),
    activeJobsPerUser: number(env.ACTIVE_JOBS, 2),
    queuedJobsTotal: number(env.QUEUED_JOBS, 50),
    concurrency: number(env.JOB_CONCURRENCY, 2),
    preview: env.PREVIEW !== 'false',
    experimentalIdml: env.EXPERIMENTAL_IDML === 'true',
    trustProxy: env.TRUST_PROXY === 'true' ? true : env.TRUST_PROXY || false,
  };
}
