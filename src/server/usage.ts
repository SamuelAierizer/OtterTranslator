/** What a person has used: numbers only, never text, names or files. */
import { getDb } from './db.js';
import type { Config } from './config.js';

export interface UsageSummary {
  documents: number;
  characters: number;
  /** Characters that did not have to be sent. */
  saved: number;
  /** Share of all characters that did not have to be sent, 0 to 1. */
  savedShare: number;
  languages: Array<{ from: string; to: string; documents: number; characters: number }>;
  months: Array<{ month: string; documents: number; characters: number }>;
  today: { uploads: number; limit: number };
  /** The monthly characters of the shared translation service; null where translation is not real. */
  budget: { used: number; limit: number } | null;
}

export async function usageOf(config: Config, userId: string, budget: { used(): Promise<number>; limit: number } | null): Promise<UsageSummary> {
  const db = getDb();
  const total = (await db.get<{ documents: number; sent: number; saved: number }>(
    'SELECT count(*) AS documents, coalesce(sum(characters_sent),0) AS sent, coalesce(sum(characters_saved),0) AS saved FROM usage WHERE user_id=?', [userId]))!;
  const languages = await db.all<{ from: string; to: string; documents: number; characters: number }>(
    'SELECT from_lang AS "from", to_lang AS "to", count(*) AS documents, sum(characters_sent) AS characters FROM usage WHERE user_id=? GROUP BY from_lang, to_lang ORDER BY documents DESC LIMIT 20', [userId]);
  const months = await db.all<{ month: string; documents: number; characters: number }>(
    'SELECT substr(at,1,7) AS month, count(*) AS documents, sum(characters_sent) AS characters FROM usage WHERE user_id=? GROUP BY month ORDER BY month DESC LIMIT 12', [userId]);
  const uploads = (await db.get<{ n: number }>("SELECT count(*) AS n FROM jobs WHERE user_id=? AND julianday(created_at)>julianday('now','-1 day')", [userId]))!.n;
  const all = total.sent + total.saved;
  return {
    documents: total.documents, characters: total.sent, saved: total.saved, savedShare: all ? total.saved / all : 0,
    languages, months: months.reverse(), today: { uploads, limit: config.uploadsPerDay },
    budget: budget ? { used: await budget.used(), limit: budget.limit } : null,
  };
}
