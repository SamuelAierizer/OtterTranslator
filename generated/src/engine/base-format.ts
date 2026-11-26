/**
 * Text is sent with as few markers as possible: the look that needs the most of them becomes the
 * unmarked one, and text without formatting is marked `[f0]` where it is the exception. Markers cost
 * characters, and each one is a chance for a translator to misplace it.
 */
export const PLAIN = 'f0';

const MARKER = /(\[(?:\/?[fh]\d+|o\d+\/|br\/)\])/;
const pieces = (text: string): string[] => text.split(MARKER).filter(Boolean);
const formatOf = (piece: string): string | null => piece.match(/^\[(f\d+)\]$/)?.[1] ?? null;
const isFormatEnd = (piece: string): boolean => /^\[\/f\d+\]$/.test(piece);
/** What formatting does not reach over. */
const isWall = (piece: string): boolean => /^\[(?:\/?h\d+|o\d+\/)\]$/.test(piece);

export interface Unmarked {
  sent: string;
  /** The look that is not marked, with the spaces it has at the ends; null for none. */
  base: Base | null;
}
export interface Base { format: string; before: string; after: string }

/** Marks text without formatting, except the spaces around it. */
const marked = (text: string): string => text.replace(/\S(?:[^]*\S)?/, (words) => `[${PLAIN}]${words}[/${PLAIN}]`);

export function unmark(text: string): Unmarked {
  const pairs = new Map<string, number>();
  const letters = new Map<string, number>();
  let plainStretches = 0;
  let format: string | null = null;
  for (const piece of pieces(text)) {
    const opened = formatOf(piece);
    if (opened) { format = opened; pairs.set(opened, (pairs.get(opened) ?? 0) + 1); continue; }
    if (isFormatEnd(piece)) { format = null; continue; }
    if (MARKER.test(piece) || !piece.trim()) continue;
    if (format) letters.set(format, (letters.get(format) ?? 0) + piece.trim().length);
    else plainStretches++;
  }
  const all = [...pairs.values()].reduce((sum, count) => sum + count, 0);
  let base: string | null = null;
  let fewest = all;
  for (const [candidate, count] of pairs) {
    const markers = all - count + plainStretches;
    const more = base !== null && (letters.get(candidate) ?? 0) > (letters.get(base) ?? 0);
    if (markers < fewest || (markers === fewest && more)) { base = candidate; fewest = markers; }
  }
  if (!base) return { sent: text, base: null };
  const sent = pieces(text).map((piece) => {
    const opened = formatOf(piece);
    if (opened) format = opened;
    if (isFormatEnd(piece)) format = null;
    if (piece === `[${base}]` || piece === `[/${base}]`) return '';
    return format || MARKER.test(piece) || !piece.trim() ? piece : marked(piece);
  }).join('');
  const [before, after] = [sent.match(/^\s*/)![0], sent.match(/\s*$/)![0]];
  return { sent: sent.trim(), base: { format: base, before, after } };
}

/** Gives a translation its unmarked look back. */
export function mark(text: string, base: Base | null): string {
  if (!base) return text;
  let result = '';
  let stretch = '';
  let plain = false;
  let format: string | null = null;
  const end = (): void => {
    result += stretch.replace(/\[br\/\]/g, '') ? `[${base.format}]${stretch}[/${base.format}]` : stretch;
    stretch = '';
  };
  for (const piece of pieces(base.before + text + base.after)) {
    const opened = formatOf(piece);
    if (opened) {
      end();
      plain = opened === PLAIN;
      format = opened;
      if (!plain) result += piece;
    } else if (isFormatEnd(piece)) {
      if (!plain) result += piece;
      plain = false;
      format = null;
    } else if (format) result += piece;
    else if (isWall(piece)) { end(); result += piece; }
    else stretch += piece;
  }
  end();
  return result;
}
