import { reactive } from 'vue';

/** What was typed and not saved, by document and paragraph. Stays while the app is open. */
const drafts = reactive(new Map<string, Array<string | null>>());
const keyOf = (jobId: string, position: number): string => `${jobId}:${position}`;

export const draftOf = (jobId: string, position: number): Array<string | null> | undefined => drafts.get(keyOf(jobId, position));
export function keepDraft(jobId: string, position: number, texts: Array<string | null>): void { drafts.set(keyOf(jobId, position), [...texts]); }
export function dropDraft(jobId: string, position: number): void { drafts.delete(keyOf(jobId, position)); }
export function forgetDrafts(): void { drafts.clear(); }
