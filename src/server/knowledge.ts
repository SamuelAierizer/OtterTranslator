/** What a person knows about how things are translated: word lists with prescribed words and known wrong translations. */
import { randomUUID } from 'crypto';
import { getDb } from './db.js';
import { TermList, type Term } from '../engine/terms.js';
import { neutralSentence } from '../engine/sentences.js';

export interface Glossary { id: string; name: string; from_lang: string; to_lang: string; terms: number }
export interface StoredTerm { id: string; source: string; target: string; wrong: string[]; checkOnly: boolean; note: string }

export class KnowledgeError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'KnowledgeError';
  }
}

const MAX_TEXT = 400;
const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

const parseList = (text: string): string[] => { try { const list = JSON.parse(text); return Array.isArray(list) ? list.filter((item) => typeof item === 'string') : []; } catch { return []; } };

export async function listGlossaries(userId: string): Promise<Glossary[]> {
  return getDb().all<Glossary>(
    `SELECT g.id, g.name, g.from_lang, g.to_lang, (SELECT count(*) FROM terms t WHERE t.glossary_id=g.id) AS terms
     FROM glossaries g WHERE g.user_id=? ORDER BY g.name COLLATE NOCASE`, [userId]);
}

/** A list of the person's, or an error that does not say whether it exists for someone else. */
async function owned(userId: string, id: string): Promise<Glossary> {
  const found = (await listGlossaries(userId)).find((glossary) => glossary.id === id);
  if (!found) throw new KnowledgeError(404, 'This word list was not found.');
  return found;
}

export async function createGlossary(userId: string, input: { name?: unknown; from?: unknown; to?: unknown }): Promise<Glossary> {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 80) throw new KnowledgeError(400, 'Give the list a name of up to 80 characters.');
  if (typeof input.from !== 'string' || typeof input.to !== 'string' || !LANGUAGE.test(input.from) || !LANGUAGE.test(input.to) || input.from === input.to) {
    throw new KnowledgeError(400, 'Choose different source and target languages.');
  }
  const id = randomUUID();
  await getDb().run('INSERT INTO glossaries (id,user_id,name,from_lang,to_lang) VALUES (?,?,?,?,?)', [id, userId, name, input.from, input.to]);
  return owned(userId, id);
}

export async function removeGlossary(userId: string, id: string): Promise<void> {
  await owned(userId, id);
  await getDb().run('DELETE FROM glossaries WHERE id=?', [id]);
}

export async function termsOf(userId: string, glossaryId: string): Promise<StoredTerm[]> {
  await owned(userId, glossaryId);
  const rows = await getDb().all<{ id: string; source: string; target: string; wrong: string; check_only: number; note: string }>(
    'SELECT * FROM terms WHERE glossary_id=? ORDER BY source COLLATE NOCASE', [glossaryId]);
  return rows.map((row) => ({ id: row.id, source: row.source, target: row.target, wrong: parseList(row.wrong), checkOnly: Boolean(row.check_only), note: row.note }));
}

export async function addTerm(userId: string, glossaryId: string, input: { source?: unknown; target?: unknown; wrong?: unknown; checkOnly?: unknown; note?: unknown }): Promise<StoredTerm> {
  await owned(userId, glossaryId);
  const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
  const source = text(input.source);
  const target = text(input.target);
  if (!source || !target) throw new KnowledgeError(400, 'Both the word and its translation are needed.');
  if (source.length > MAX_TEXT || target.length > MAX_TEXT) throw new KnowledgeError(400, `A word or its translation can be up to ${MAX_TEXT} characters.`);
  const wrong = (Array.isArray(input.wrong) ? input.wrong : []).map(text).filter(Boolean).slice(0, 20);
  const note = text(input.note).slice(0, 200);
  const id = randomUUID();
  // The same word again replaces what was said before.
  await getDb().run('DELETE FROM terms WHERE glossary_id=? AND lower(source)=lower(?)', [glossaryId, source]);
  await getDb().run('INSERT INTO terms (id,glossary_id,source,target,wrong,check_only,note) VALUES (?,?,?,?,?,?,?)', [id, glossaryId, source, target, JSON.stringify(wrong), input.checkOnly === true, note]);
  return { id, source, target, wrong, checkOnly: input.checkOnly === true, note };
}

export async function removeTerm(userId: string, id: string): Promise<void> {
  const row = await getDb().get<{ glossary_id: string }>('SELECT glossary_id FROM terms WHERE id=?', [id]);
  if (!row) throw new KnowledgeError(404, 'This word was not found.');
  await owned(userId, row.glossary_id);
  await getDb().run('DELETE FROM terms WHERE id=?', [id]);
}

/** Splits a line of a table that is separated by commas, semicolons or tabs, with quotes where a value has the separator. */
function splitLine(line: string, separator: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') { cell += '"'; i++; } else if (char === '"') quoted = false; else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === separator) { cells.push(cell); cell = ''; } else cell += char;
  }
  cells.push(cell);
  return cells.map((value) => value.trim());
}

/** Reads a table: word, translation, and optionally wrong translations (separated by `|`) and a note. */
export function parseTable(text: string): Array<{ source: string; target: string; wrong: string[]; note: string }> {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) return [];
  const separator = [',', ';', '\t'].map((candidate) => [candidate, lines[0].split(candidate).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows = lines.map((line) => splitLine(line, separator));
  const header = rows[0].map((cell) => cell.toLowerCase());
  const named = header.includes('source') && header.includes('target');
  const column = (name: string, fallback: number): number => (named ? header.indexOf(name) : fallback);
  const [source, target, wrong, note] = [column('source', 0), column('target', 1), column('wrong', 2), column('note', 3)];
  return rows.slice(named ? 1 : 0).flatMap((row) => (row[source] && row[target] ? [{
    source: row[source], target: row[target], wrong: wrong >= 0 && row[wrong] ? row[wrong].split('|').map((item) => item.trim()).filter(Boolean) : [], note: note >= 0 ? row[note] ?? '' : '',
  }] : []));
}

export async function importTable(userId: string, glossaryId: string, text: string): Promise<{ added: number; skipped: number }> {
  const rows = parseTable(text);
  if (!rows.length) throw new KnowledgeError(400, 'No words were found. Use one line for each word: the word, then its translation.');
  let added = 0;
  for (const row of rows.slice(0, 20000)) {
    try { await addTerm(userId, glossaryId, row); added++; } catch { /* too long or empty: skipped */ }
  }
  return { added, skipped: rows.length - added };
}

const quote = (value: string): string => (/[",;\n\t]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
export async function exportTable(userId: string, glossaryId: string): Promise<string> {
  const terms = await termsOf(userId, glossaryId);
  return ['source,target,wrong,note', ...terms.map((term) => [term.source, term.target, term.wrong.join('|'), term.note].map(quote).join(','))].join('\n') + '\n';
}

/** The words that apply to a document: those of the chosen lists, or of all the person's lists for the same languages. */
export async function termsFor(userId: string, from: string, to: string, chosen: string[] | null): Promise<Term[]> {
  const rows = await getDb().all<{ source: string; target: string; wrong: string; check_only: number }>(
    `SELECT t.source, t.target, t.wrong, t.check_only FROM terms t JOIN glossaries g ON g.id=t.glossary_id
     WHERE g.user_id=? AND g.from_lang=? AND g.to_lang=? ${chosen ? `AND g.id IN (${chosen.map(() => '?').join(',') || "''"})` : ''}
     ORDER BY length(t.source) DESC`, [userId, from, to, ...(chosen ?? [])]);
  return rows.map((row) => ({ source: row.source, target: row.target, wrong: parseList(row.wrong), checkOnly: Boolean(row.check_only) }));
}

/** The person's words that stand in a text, with their notes. */
export async function termsIn(userId: string, from: string, to: string, chosen: string[] | null, text: string): Promise<Array<{ source: string; target: string; note: string }>> {
  const terms = await termsFor(userId, from, to, chosen);
  const present = new TermList(terms).present(text);
  const notes = new Map((await getDb().all<{ source: string; note: string }>(
    `SELECT t.source, t.note FROM terms t JOIN glossaries g ON g.id=t.glossary_id WHERE g.user_id=? AND g.from_lang=? AND g.to_lang=?`, [userId, from, to])).map((row) => [row.source.toLowerCase(), row.note]));
  return present.map((term) => ({ source: term.source, target: term.target, note: notes.get(term.source.toLowerCase()) ?? '' }));
}

/** A correction kept for later documents. Source and target are stored with neutral marker numbers. */
export interface Remembered { id: string; from_lang: string; to_lang: string; source: string; target: string; created_at: string }
interface Pair { from: string; to: string }

/** Keeps corrected pieces for later documents, replacing what was kept for the same source. */
export async function remember(userId: string, { from, to }: Pair, pieces: Array<{ source: string; target: string }>): Promise<void> {
  for (const { source, target } of pieces) {
    const neutral = neutralSentence(source);
    await getDb().run(
      `INSERT INTO remembered (id,user_id,from_lang,to_lang,source,target) VALUES (?,?,?,?,?,?)
       ON CONFLICT (user_id,from_lang,to_lang,source) DO UPDATE SET target=excluded.target, created_at=CURRENT_TIMESTAMP`,
      [randomUUID(), userId, from, to, neutral.text, neutral.toNeutral(target)]);
  }
}

/** Forgets pieces that were kept with exactly this translation; another one kept since stays. */
export async function forget(userId: string, { from, to }: Pair, pieces: Array<{ source: string; target: string }>): Promise<void> {
  for (const { source, target } of pieces) {
    const neutral = neutralSentence(source);
    await getDb().run('DELETE FROM remembered WHERE user_id=? AND from_lang=? AND to_lang=? AND source=? AND target=?', [userId, from, to, neutral.text, neutral.toNeutral(target)]);
  }
}

/** What the translation engine asks with a neutral source. */
export function rememberedFor(userId: string, { from, to }: Pair): { get(text: string): Promise<string | undefined> } {
  return {
    get: async (text) => (await getDb().get<{ target: string }>('SELECT target FROM remembered WHERE user_id=? AND from_lang=? AND to_lang=? AND source=?', [userId, from, to, text]))?.target,
  };
}

export async function listRemembered(userId: string): Promise<Remembered[]> {
  return getDb().all<Remembered>('SELECT id, from_lang, to_lang, source, target, created_at FROM remembered WHERE user_id=? ORDER BY created_at DESC, source COLLATE NOCASE', [userId]);
}

export async function removeRemembered(userId: string, id: string): Promise<void> {
  const removed = await getDb().get<{ id: string }>('DELETE FROM remembered WHERE id=? AND user_id=? RETURNING id', [id, userId]);
  if (!removed) throw new KnowledgeError(404, 'This remembered correction was not found.');
}
