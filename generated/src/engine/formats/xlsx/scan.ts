/**
 * Reads XML without building a tree. Sheets can have millions of cells, nearly all of them numbers;
 * only the few places that matter are looked at, and changed where they stand.
 */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const decode = (text: string): string => (text.includes('&') ? text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (match, hex: string, decimal: string, name: string) => {
  const code = hex ? parseInt(hex, 16) : decimal ? Number(decimal) : null;
  return code === null ? ENTITIES[name] ?? match : code <= 0x10ffff ? String.fromCodePoint(code) : match;
}) : text);
export const encode = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const encodeAttribute = (text: string): string => encode(text).replace(/"/g, '&quot;').replace(/[\t\n\r]/g, (character) => `&#${character.charCodeAt(0)};`);

/** A tag, which may be changed. */
export class Tag {
  private changes: Map<string, string | null> | null = null;
  constructor(private xml: string, readonly start: number, readonly end: number, readonly name: string, readonly prefix: string, readonly closing: boolean, readonly selfClosing: boolean) {}

  get source(): string { return this.xml.slice(this.start, this.end); }

  get(attribute: string): string | null {
    // Attribute names are plain, so the expression is safe.
    const match = this.source.match(new RegExp(`\\s(?:[\\w.-]+:)?${attribute}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
    return match ? decode(match[1] ?? match[2]) : null;
  }

  /** Null removes the attribute. */
  set(attribute: string, value: string | null): void {
    (this.changes ??= new Map()).set(attribute, value);
  }

  get edit(): Edit | null {
    if (!this.changes) return null;
    let text = this.source;
    for (const [attribute, value] of this.changes) {
      const pattern = new RegExp(`(\\s)((?:[\\w.-]+:)?${attribute})\\s*=\\s*(?:"[^"]*"|'[^']*')`);
      if (value === null) text = text.replace(pattern, '');
      else if (pattern.test(text)) text = text.replace(pattern, (_match, space: string, name: string) => `${space}${name}="${encodeAttribute(value)}"`);
      else text = text.replace(/\s*(\/?)>$/, (_match, slash: string) => ` ${attribute}="${encodeAttribute(value)}"${slash}>`);
    }
    return text === this.source ? null : { start: this.start, end: this.end, text };
  }
}

/** A piece of XML to be replaced. */
export interface Edit { start: number; end: number; text: string }

export function applyEdits(xml: string, edits: Edit[]): string {
  let result = '';
  let at = 0;
  for (const edit of [...edits].sort((a, b) => a.start - b.start || a.end - b.end)) {
    result += xml.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return result + xml.slice(at);
}

/** Calls `visit` for each tag, in order. Throws when tags do not fit together. */
export function scan(xml: string, visit: (tag: Tag) => void): void {
  const open: string[] = [];
  const fail = (): never => { throw new Error('The XML is damaged'); };
  for (let at = xml.indexOf('<'); at >= 0; at = xml.indexOf('<', at)) {
    if (xml.startsWith('<!--', at)) { at = xml.indexOf('-->', at); if (at < 0) fail(); continue; }
    if (xml.startsWith('<![CDATA[', at)) { at = xml.indexOf(']]>', at); if (at < 0) fail(); continue; }
    if (xml.startsWith('<?', at)) { at = xml.indexOf('?>', at); if (at < 0) fail(); continue; }
    let end = at + 1;
    for (let quote = ''; ; end++) {
      if (end >= xml.length) fail();
      const character = xml[end];
      if (quote) { if (character === quote) quote = ''; } else if (character === '"' || character === "'") quote = character;
      else if (character === '>') break;
      else if (character === '<') fail();
    }
    const closing = xml[at + 1] === '/';
    const selfClosing = xml[end - 1] === '/';
    const from = at + (closing ? 2 : 1);
    let to = from;
    for (; to < end; to++) { const code = xml.charCodeAt(to); if (code <= 32 || code === 47) break; }
    if (to === from) fail();
    const full = xml.slice(from, to);
    const colon = full.indexOf(':');
    if (closing) { if (open.pop() !== full) fail(); } else if (!selfClosing) open.push(full);
    visit(new Tag(xml, at, end + 1, full.slice(colon + 1), full.slice(0, colon + 1), closing, selfClosing));
    at = end + 1;
  }
  if (open.length) fail();
}
