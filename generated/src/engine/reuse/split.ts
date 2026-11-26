/**
 * Cuts a text with markers into sentences. A cut too few only means less is reused; a cut in the
 * wrong place would tear a sentence, so in doubt there is none.
 */
export interface Sentence {
  text: string;
  /** The space and line breaks up to the next sentence. */
  after: string;
}

const ABBREVIATIONS = new Set([
  'dr', 'prof', 'mr', 'mrs', 'ms', 'st', 'sr', 'jr', 'no', 'nr', 'vol', 'fig', 'pp', 'pag', 'art', 'al', 'lit', 'cap', 'cca', 'ca', 'approx', 'vs', 'etc', 'incl', 'resp', 'ref', 'rev', 'tel', 'max', 'min', 'gen', 'col', 'inc', 'ltd', 'dept', 'eds', 'ed',
  'kb', 'pl', 'ill', 'ún', 'sz', 'ld', 'vö', 'stb', 'kft', 'zrt', 'ifj', 'özv', 'szt',
  'str', 'bd', 'bl', 'ap', 'et', 'sc', 'jud', 'loc', 'sf', 'pt', 'ing', 'ec', 'dl', 'dna', 'dvs', 'dv', 'int', 'cf', 'obs', 'pct', 'alin', 'ex', 'op', 'cit', 'arh', 'ind', 'com', 'mun',
  'bzw', 'usw', 'evtl', 'ggf', 'inkl', 'abs', 'tab', 'abb', 'hr', 'fr', 'nr', 'bspw', 'zzgl',
]);

const STOP = new RegExp([
  /([.!?…؟।]+|[。！？])/,
  // What closes with the sentence: quotes, brackets, formatting, the number of a note.
  /(?:["'”’»)]|\[\/[fh]\d{1,6}\]|\[o\d{1,6}\/\])*/u,
  /((?:\s|\[br\/\])*)/,
  // What the next one may begin with.
  /(?=(?:["'“„«(‘¿¡]|\[[fh]\d{1,6}\]|\[o\d{1,6}\/\]\s?)*[\p{Lu}\p{Lt}\p{Lo}\p{N}])/u,
].map(({ source }) => source).join(''), 'gu');

const MARKER = /\[(?:\/?[fh]\d+|o\d+\/|br\/)\]/g;

/** Whether a full stop after this text belongs to its last word. */
function isAbbreviated(before: string): boolean {
  const word = before.replace(MARKER, ' ').match(/[^\s("'„“«]+$/)?.[0] ?? '';
  return /^\p{L}$/u.test(word) || /^\d{1,2}$/.test(word) || /\p{L}\.\s?\p{L}/u.test(word) || /^[IVXLCDM]+$/.test(word) || ABBREVIATIONS.has(word.toLowerCase());
}

const depth = (text: string): number => (text.match(/\[[fh]\d+\]/g)?.length ?? 0) - (text.match(/\[\/[fh]\d+\]/g)?.length ?? 0);

export function splitSentences(text: string): Sentence[] {
  const sentences: Sentence[] = [];
  let start = 0;
  let open = 0;
  let looked = 0;
  for (const match of text.matchAll(STOP)) {
    const [whole, stop, after] = match;
    const end = match.index + whole.length;
    if (!after && !/[。！？]/.test(stop)) continue;
    if (stop === '.' && isAbbreviated(text.slice(Math.max(start, match.index - 40), match.index))) continue;
    open += depth(text.slice(looked, end));
    looked = end;
    if (open) continue;
    sentences.push({ text: text.slice(start, end - after.length), after });
    start = end;
  }
  if (start < text.length || !sentences.length) sentences.push({ text: text.slice(start), after: '' });
  return sentences;
}
