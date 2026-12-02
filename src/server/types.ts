export interface User {
  id: string;
  email: string;
  password_hash: string | null;
  disabled: number;
  created_at: string;
}

export interface Session {
  id: string;
  user_id: string;
  token: string;
  created_at: string;
  expires_at: string;
}

export interface MagicToken {
  id: string;
  email: string;
  token: string;
  used: boolean;
  created_at: string;
  expires_at: string;
}

export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'blocked' | 'quota_exhausted';

export interface Job {
  source_format: string;
  source_version: string | null;
  working_format: string;
  converter: string | null;
  converter_version: string | null;
  source_revision: string | null;
  revision: number;
  translation_revision: number;
  published_revision: number;
  preflight_required: number;
  review_state: 'pending' | 'ready' | 'review_required';
  deleting: number;
  checkpoint: string | null;
  translation_data: string | null;
  id: string;
  user_id: string;
  status: JobStatus;
  stage: string;
  progress: number;
  retained_blocks: number;
  original_name: string;
  format: string;
  size: number;
  input_filename: string;
  output_filename: string | null;
  from_lang: string;
  to_lang: string;
  error_message: string | null;
  created_at: string;
  expires_at: string;
  completed_at: string | null;
  issues: number;
  corrections: number;
  updating: number;
  /** JSON: keys of the places a person has checked. */
  checked: string;
  /** JSON: places whose remedy is applied. */
  remedies: string;
  /** JSON: the word lists chosen for it; null for all that fit its languages. */
  glossaries: string | null;
}

export interface QuotaUsage {
  id: string;
  provider: string;
  month: string;
  characters_used: number;
  created_at: string;
}

// The quota contract belongs to the engine — it is the engine that spends the budget, and the
// server only supplies the storage. Re-exported here so server code has one place to import from.
export type { QuotaStore } from '../engine/types.js';
