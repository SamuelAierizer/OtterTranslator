/**
 * Microsoft Translator drops or empties bracket markers in plain-text mode, so markers travel as
 * inline tags in its HTML mode instead. Tag names avoid real HTML elements: `<h1>` would be a
 * heading and split the sentence. Bracket tags, inline tags and their escapes keep their lengths,
 * so sentence lengths stay valid unless text needed escaping.
 */

const TO_TAG: Record<string, string> = { f: 'f', h: 'k' };
const FROM_TAG: Record<string, string> = { f: 'f', k: 'h' };
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Splits out markers and dynamic-dictionary annotations; even parts are text. */
const SOURCE_TOKEN = /(\[(?:\/?[fh]\d+|o\d+\/|br\/)\]|<\/?mstrans:dictionary[^<>]*>|\t)/u;

export function toMarkup(text: string): string {
  return text.split(SOURCE_TOKEN).map((part, index) => {
    if (index % 2 === 0) return part.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    if (part === '\t') return '<t/>';
    if (part === '[br/]') return '<br/>';
    if (part.startsWith('<')) return part;
    return part.replace(/^\[(\/?)([fh])(\d+)\]$/, (_, close: string, kind: string, id: string) => `<${close}${TO_TAG[kind]}${id}>`)
      .replace(/^\[(o\d+)\/\]$/, '<$1/>');
  }).join('');
}

export function fromMarkup(html: string): string {
  return html
    .replace(/<\s*(\/?)\s*([fk])(\d+)\s*>/giu, (_, close: string, kind: string, id: string) => `[${close}${FROM_TAG[kind.toLowerCase()]}${id}]`)
    .replace(/<\s*(o\d+)\s*\/?\s*>(?:<\/\s*\1\s*>)?/giu, (_, tag: string) => `[${tag.toLowerCase()}/]`)
    .replace(/<\s*br\s*\/?\s*>/giu, '[br/]')
    .replace(/<\s*t\s*\/?\s*>(?:<\/\s*t\s*>)?/giu, '\t')
    .replace(/&(amp|lt|gt|quot|apos|nbsp);|&#(\d+);|&#x([0-9a-f]+);/giu, (_entity, name?: string, dec?: string, hex?: string) =>
      name ? ENTITIES[name.toLowerCase()] : String.fromCodePoint(dec ? Number(dec) : parseInt(hex!, 16)));
}
