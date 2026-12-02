import { computed, reactive } from 'vue';
import { api } from './api';

export interface SessionUser { admin?: boolean; email: string; createdAt: string; hasPassword: boolean; needsCurrentPassword: boolean }
/** A kind of file that can be translated. */
export interface FileFormat { experimental?: boolean; id: string; /** With the dot. */ extension: string; name: string; program: string }
export interface SessionInfo {
  user: SessionUser | null;
  registration: 'open' | 'closed' | 'allowlist';
  /** Whether people need an invitation code to create an account. */
  signupCode: boolean;
  emailLinks: boolean;
  demo: boolean;
  preview: boolean;
  formats: FileFormat[];
  limits: { maxUploadBytes: number; uploadsPerDay: number; activeJobs: number; retentionDays: number };
}

const state = reactive<{ info: SessionInfo | null }>({ info: null });

/** Who is signed in and what this server offers. */
export const session = {
  info: computed(() => state.info),
  user: computed(() => state.info?.user ?? null),
  async load(): Promise<SessionInfo> {
    state.info = await api<SessionInfo>('/api/session');
    return state.info;
  },
  async ensure(): Promise<SessionInfo> { return state.info ?? this.load(); },
  /** The next question loads it again. */
  forget(): void { state.info = null; },
  async signOut(): Promise<void> {
    await api('/api/auth/logout', { method: 'POST' });
    state.info = null;
  },
};
