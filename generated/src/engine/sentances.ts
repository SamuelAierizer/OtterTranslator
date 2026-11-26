/**
 * The same sentence may carry other marker numbers in another document. Numbering markers by their
 * order makes a remembered sentence usable wherever its formatting has the same shape.
 */
const NUMBERED = /\[(\/?)([fho])(\d+)(\/?)\]/g;

export interface NeutralSentence {
  /** The sentence with its markers numbered from 1. */
  text: string;
  toNeutral(translation: string): string;
  fromNeutral(translation: string): string;
}

function renumber(text: string, ids: Map<string, string>): string {
  return text.replace(NUMBERED, (match, slash: string, kind: string, id: string, end: string) => {
    const other = ids.get(kind + id);
    return other === undefined ? match : `[${slash}${kind}${other}${end}]`;
  });
}

export function neutralSentence(source: string): NeutralSentence {
  const ids = new Map<string, string>();
  const back = new Map<string, string>();
  const count: Record<string, number> = { f: 0, h: 0, o: 0 };
  for (const [, , kind, id] of source.matchAll(NUMBERED)) {
    if (ids.has(kind + id)) continue;
    const next = String(++count[kind]);
    ids.set(kind + id, next);
    back.set(kind + next, id);
  }
  const text = renumber(source, ids).normalize('NFC').replace(/\s+/g, (space) => (space.includes('\t') ? '\t' : ' ')).trim();
  return { text, toNeutral: (translation) => renumber(translation, ids), fromNeutral: (translation) => renumber(translation, back) };
}
