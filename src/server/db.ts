import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import { mkdir } from 'fs/promises';

// Resolved per `initDb()` call rather than at module load: the module is imported long before
// the process environment is final (tests point DB_PATH at a temp file after importing), and a
// path captured at load time silently falls back to the production /data path.
function resolveDbPath(): string {
  return process.env.DB_PATH || '/data/app.db';
}

export interface Database {
  run(sql: string, params?: any[]): Promise<void>;
  get<T>(sql: string, params?: any[]): Promise<T | undefined>;
  all<T>(sql: string, params?: any[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
  /** Execute a guarded batch on the SQLite writer without yielding. */
  atomic(statements: Array<{ sql: string; params?: any[] }>, guard?: { sql: string; params?: any[] }): boolean;
}

let db: DatabaseSync | null = null;
let dbReady: Promise<void> | null = null;

type SqlValue = null | number | bigint | string | Uint8Array;

// node:sqlite rejects booleans and undefined, which callers may pass as parameters.
function toSql(value: any): SqlValue {
  if (value === undefined) return null;
  return typeof value === 'boolean' ? Number(value) : value;
}

export function getDb(): Database {
  if (!db) {
    throw new Error('Database not initialized. Call initDb() first.');
  }
  return wrapDb(db);
}

export async function initDb(): Promise<Database> {
  if (db) { await dbReady; return wrapDb(db); }
  await mkdir(path.dirname(resolveDbPath()), { recursive: true });
  // A concurrent initDb() may have opened the connection while the directory was created.
  if (db) { await dbReady; return wrapDb(db); }

  const opened = new DatabaseSync(resolveDbPath());
  db = opened;
  opened.exec('PRAGMA busy_timeout=5000');
  dbReady = setupSchema(opened);
  try {
    await dbReady;
  } catch (error) {
    opened.close();
    db = null;
    dbReady = null;
    throw error;
  }
  return wrapDb(opened);
}

export async function closeDb(): Promise<void> {
  if (!db) return;
  db.close();
  db = null;
  dbReady = null;
}

function wrapDb(database: DatabaseSync): Database {
  return {
    run: async (sql: string, params: any[] = []): Promise<void> => {
      database.prepare(sql).run(...params.map(toSql));
    },
    get: async <T,>(sql: string, params: any[] = []): Promise<T | undefined> => {
      const row = database.prepare(sql).get(...params.map(toSql));
      // Rows have a null prototype; copy them into plain objects for callers.
      return row === undefined ? undefined : ({ ...(row as object) } as T);
    },
    all: async <T,>(sql: string, params: any[] = []): Promise<T[]> =>
      database.prepare(sql).all(...params.map(toSql)).map(row => ({ ...(row as object) }) as T),
    exec: async (sql: string): Promise<void> => {
      database.exec(sql);
    },
    atomic: (statements, guard): boolean => {
      database.exec('BEGIN IMMEDIATE');
      try {
        if (guard && !database.prepare(guard.sql).get(...(guard.params ?? []).map(toSql))) { database.exec('ROLLBACK'); return false; }
        for (const { sql, params = [] } of statements) database.prepare(sql).run(...params.map(toSql));
        database.exec('COMMIT');
        return true;
      } catch (error) { database.exec('ROLLBACK'); throw error; }
    },
    close: async (): Promise<void> => {
      database.close();
    },
  };
}

async function setupSchema(database: DatabaseSync): Promise<void> {
  const schema = `
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT,
      disabled INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS provider_credentials (
      scope TEXT PRIMARY KEY, provider TEXT NOT NULL, secret TEXT NOT NULL, region TEXT, plan TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS company_access (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TRIGGER IF NOT EXISTS delete_user_credentials AFTER DELETE ON users
    BEGIN DELETE FROM provider_credentials WHERE scope=OLD.id; END;
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token TEXT UNIQUE NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      expires_at DATETIME NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS magic_tokens (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      token TEXT UNIQUE NOT NULL,
      used BOOLEAN DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      expires_at DATETIME NOT NULL
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      input_filename TEXT NOT NULL,
      output_filename TEXT,
      from_lang TEXT NOT NULL,
      to_lang TEXT NOT NULL,
      error_message TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      completed_at DATETIME,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- Keyed by provider and calendar month, matching how the providers meter their free tiers.
    -- Deliberately not per user: the budget being protected is the account's, not a person's.
    CREATE TABLE IF NOT EXISTS quota_usage (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      month TEXT NOT NULL,
      characters_used INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(provider, month)
    );

    CREATE TABLE IF NOT EXISTS glossaries (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      from_lang TEXT NOT NULL,
      to_lang TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS terms (
      id TEXT PRIMARY KEY,
      glossary_id TEXT NOT NULL,
      source TEXT NOT NULL,
      target TEXT NOT NULL,
      wrong TEXT DEFAULT '[]',
      check_only INTEGER DEFAULT 0,
      note TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (glossary_id) REFERENCES glossaries(id) ON DELETE CASCADE
    );

    -- Corrections a person chose to remember for later documents; kept until they remove them.
    CREATE TABLE IF NOT EXISTS remembered (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      from_lang TEXT NOT NULL,
      to_lang TEXT NOT NULL,
      source TEXT NOT NULL,
      target TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (user_id, from_lang, to_lang, source),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    -- Numbers only, never text or names; kept when a document is deleted.
    CREATE TABLE IF NOT EXISTS usage (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      at TEXT NOT NULL,
      from_lang TEXT NOT NULL,
      to_lang TEXT NOT NULL,
      format TEXT NOT NULL,
      characters_sent INTEGER DEFAULT 0,
      characters_saved INTEGER DEFAULT 0,
      paragraphs INTEGER DEFAULT 0,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_usage_user_id ON usage(user_id);
    CREATE INDEX IF NOT EXISTS idx_glossaries_user_id ON glossaries(user_id);
    CREATE INDEX IF NOT EXISTS idx_terms_glossary_id ON terms(glossary_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_magic_tokens_email ON magic_tokens(email);
    CREATE INDEX IF NOT EXISTS idx_magic_tokens_expires_at ON magic_tokens(expires_at);
    CREATE INDEX IF NOT EXISTS idx_jobs_user_id ON jobs(user_id);
    CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
    CREATE INDEX IF NOT EXISTS idx_jobs_created_at ON jobs(created_at);
    CREATE INDEX IF NOT EXISTS idx_quota_usage_provider_month ON quota_usage(provider, month);
  `;

  database.exec(schema);
  const wrapped = wrapDb(database);
  const columns = await wrapped.all<{name: string}>('PRAGMA table_info(jobs)');
  const added: Record<string, string> = {
    source_format: 'TEXT', source_version: 'TEXT', working_format: 'TEXT', converter: 'TEXT', converter_version: 'TEXT',
    source_revision: 'TEXT', revision: 'INTEGER NOT NULL DEFAULT 0', published_revision: 'INTEGER NOT NULL DEFAULT 0',
    preflight_required: 'INTEGER NOT NULL DEFAULT 0', review_state: "TEXT NOT NULL DEFAULT 'pending'", deleting: 'INTEGER NOT NULL DEFAULT 0',
    translation_revision: 'INTEGER NOT NULL DEFAULT 0', checkpoint: 'TEXT', translation_data: 'TEXT',
    stage: "TEXT DEFAULT 'queued'", progress: 'INTEGER DEFAULT 0', retained_blocks: 'INTEGER DEFAULT 0', original_name: "TEXT DEFAULT 'document.docx'",
    format: "TEXT DEFAULT 'docx'", size: 'INTEGER DEFAULT 0', expires_at: 'TEXT', issues: 'INTEGER DEFAULT 0',
    corrections: 'INTEGER DEFAULT 0', updating: 'INTEGER DEFAULT 0', checked: "TEXT DEFAULT '[]'", remedies: "TEXT DEFAULT '[]'", glossaries: 'TEXT',
  };
  for (const [name, definition] of Object.entries(added)) {
    if (!columns.some(c => c.name === name)) await wrapped.run(`ALTER TABLE jobs ADD COLUMN ${name} ${definition}`);
  }
  database.exec(`
    CREATE TABLE IF NOT EXISTS artifacts (
      id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, format TEXT NOT NULL, mime TEXT NOT NULL, revision INTEGER NOT NULL,
      path TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL,
      UNIQUE(job_id,kind,revision)
    );
    -- Remote cleanup intent must survive local job/account deletion.
    CREATE TABLE IF NOT EXISTS native_operations (
      id TEXT PRIMARY KEY, job_id TEXT NOT NULL, revision INTEGER NOT NULL, service_id TEXT NOT NULL,
      fingerprint TEXT NOT NULL, request TEXT, state TEXT NOT NULL, cancel_requested INTEGER NOT NULL DEFAULT 0,
      engine_version TEXT, engine_build TEXT, duration_ms INTEGER, finding_count INTEGER, failure_code TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_native_operations_job ON native_operations(job_id);
    CREATE INDEX IF NOT EXISTS idx_artifacts_job ON artifacts(job_id);
    CREATE TABLE IF NOT EXISTS operations (
      id TEXT PRIMARY KEY, job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, directory TEXT NOT NULL, state TEXT NOT NULL
    );
  `);
  await wrapped.run('UPDATE jobs SET source_format=COALESCE(source_format,format), working_format=COALESCE(working_format,format)');
  await wrapped.run("UPDATE jobs SET review_state=CASE WHEN issues>0 THEN 'review_required' ELSE 'ready' END WHERE status='done' AND translation_data IS NULL AND revision=0");
  // Register historical files in place. Size/hash are reconciled from disk at server startup.
  await wrapped.run(`INSERT OR IGNORE INTO artifacts (id,job_id,kind,format,mime,revision,path,state)
    SELECT id||':source',id,'source',format,'application/octet-stream',0,input_filename,'published' FROM jobs`);
  await wrapped.run(`INSERT OR IGNORE INTO artifacts (id,job_id,kind,format,mime,revision,path,state)
    SELECT id||':legacy-output',id,'primary',format,'application/octet-stream',published_revision,output_filename,'published'
    FROM jobs WHERE output_filename IS NOT NULL AND published_revision=0`);
  const userColumns = await wrapped.all<{name: string}>('PRAGMA table_info(users)');
  for (const [name, definition] of Object.entries({ password_hash: 'TEXT', disabled: 'INTEGER DEFAULT 0' })) {
    if (!userColumns.some(c => c.name === name)) await wrapped.run(`ALTER TABLE users ADD COLUMN ${name} ${definition}`);
  }
  // Documents made before retention was kept per document last as long as they did then.
  await wrapped.run(`UPDATE jobs SET expires_at=strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+1 day') WHERE expires_at IS NULL`);
}
