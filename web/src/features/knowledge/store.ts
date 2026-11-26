import { shallowRef } from 'vue';
import { api, messageOf } from '@/lib/api';

export interface Glossary { id: string; name: string; from_lang: string; to_lang: string; terms: number }
export interface Term { id: string; source: string; target: string; wrong: string[]; checkOnly: boolean; note: string }

/** The person's word lists; null before they are known. */
export const glossaries = shallowRef<Glossary[] | null>(null);
export const glossariesError = shallowRef<string | null>(null);

export async function refreshGlossaries(): Promise<void> {
  try {
    glossaries.value = await api<Glossary[]>('/api/glossaries');
    glossariesError.value = null;
  } catch (error) {
    glossariesError.value = messageOf(error);
  }
}

/** The lists that fit a pair of languages. */
export const listsFor = (from: string, to: string): Glossary[] => (glossaries.value ?? []).filter((list) => list.from_lang === from && list.to_lang === to);
