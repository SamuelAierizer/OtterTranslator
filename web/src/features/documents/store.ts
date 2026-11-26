import { onScopeDispose, shallowRef } from 'vue';
import { api, messageOf } from '@/lib/api';
import { isActive, type Job } from './model';

/** The person's documents, newest first; null before they are known. */
export const documents = shallowRef<Job[] | null>(null);
export const documentsError = shallowRef<string | null>(null);

export async function refreshDocuments(): Promise<void> {
  try {
    documents.value = await api<Job[]>('/api/jobs');
    documentsError.value = null;
  } catch (error) {
    documentsError.value = messageOf(error);
  }
}

/** Keeps the list up to date while a component shows it. Often only while something is being translated. */
export function useDocuments(): void {
  let due = 0;
  const look = (): void => {
    // Looked at again each time: a new document makes it urgent.
    if (Date.now() < due && !documents.value?.some(isActive)) return;
    due = Date.now() + 20_000;
    void refreshDocuments();
  };
  look();
  const timer = setInterval(look, 2000);
  onScopeDispose(() => clearInterval(timer));
}
