/**
 * Text with formatting markers as a person edits it. A text is a row of atoms, each with its format
 * and the links it stands in, so that no edit can produce markers that do not fit together.
 */

export type Mark =
  | { kind: 'format'; bold?: true; italic?: true; underline?: true; strike?: true; raised?: true; lowered?: true; marked?: true; color?: string }
  | { kind: 'field' | 'text'; text: string }
  | { kind: 'link' | 'inserted' | 'area' | 'picture' | 'note' | 'object' };
export type Marks = Record<string, Mark>;

export interface Atom {
  /** One character, a whole object marker, or nothing for an empty link. */
  text: string;
  object: boolean;
  format: string | null;
  /** Links and similar areas around it, from the outside. */
  path: readonly string[];
}

const TOKENS = /(\[(?:\/?[fh]\d+|o\d+\/|br\/)\]|\t)/;

export function parse(text: string): Atom[] {
  const atoms: Atom[] = [];
  let format: string | null = null;
  let path: readonly string[] = [];
  /** Atoms there were when each open link began. */
  const starts: number[] = [];
  for (const piece of text.split(TOKENS).filter(Boolean)) {
    const tag = piece.match(/^\[(\/?)([fh]\d+)\]$/);
    if (tag?.[2].startsWith('f')) format = tag[1] ? null : tag[2];
    else if (tag && !tag[1]) { path = [...path, tag[2]]; starts.push(atoms.length); }
    else if (tag) {
      if (starts.pop() === atoms.length) atoms.push({ text: '', object: false, format: null, path });
      path = path.slice(0, -1);
    } else if (TOKENS.test(piece)) atoms.push({ text: piece, object: true, format, path });
    else for (const character of piece) atoms.push({ text: character, object: false, format, path });
  }
  return atoms;
}

export function serialize(atoms: readonly Atom[]): string {
  let text = '';
  let format: string | null = null;
  let open: readonly string[] = [];
  const setFormat = (next: string | null): void => {
    if (next === format) return;
    if (format) text += `[/${format}]`;
    if (next) text += `[${next}]`;
    format = next;
  };
  const setPath = (next: readonly string[]): void => {
    let common = 0;
    while (common < open.length && open[common] === next[common]) common++;
    if (common === open.length && common === next.length) return;
    setFormat(null);
    for (const id of open.slice(common).reverse()) text += `[/${id}]`;
    for (const id of next.slice(common)) text += `[${id}]`;
    open = next;
  };
  for (const atom of atoms) {
    setPath(atom.path);
    if (atom.text) setFormat(atom.format);
    text += atom.text;
  }
  setFormat(null);
  setPath([]);
  return text;
}

export const visible = (text: string): string => parse(text).map((atom) => (atom.object ? (atom.text === '\t' || atom.text === '[br/]' ? ' ' : '') : atom.text)).join('');

// --- on the screen --------------------------------------------------------------------------------

const CHIP = 'mx-px inline-flex select-none items-center rounded bg-secondary px-1 text-[0.85em] text-muted-foreground align-baseline';

function look(element: HTMLElement, mark: Mark | undefined): void {
  if (mark?.kind !== 'format') return;
  const { style } = element;
  if (mark.bold) style.fontWeight = '700';
  if (mark.italic) style.fontStyle = 'italic';
  const lines = [mark.underline && 'underline', mark.strike && 'line-through'].filter(Boolean);
  if (lines.length) style.textDecoration = lines.join(' ');
  if (mark.raised) { style.verticalAlign = 'super'; style.fontSize = '0.8em'; }
  if (mark.lowered) { style.verticalAlign = 'sub'; style.fontSize = '0.8em'; }
  if (mark.color) style.color = `color-mix(in oklch, ${mark.color} 75%, currentColor)`;
  if (mark.marked) element.classList.add('bg-check/25');
  // Other fonts and sizes cannot be shown here, but that they are there can.
  if (!lines.length) element.classList.add('underline', 'decoration-dotted', 'decoration-muted-foreground/40', 'underline-offset-4');
}

function chip(token: string, marks: Marks): HTMLElement {
  const element = document.createElement('span');
  const mark = marks[token.slice(1, -2)];
  element.dataset.token = token;
  element.contentEditable = 'false';
  element.className = CHIP;
  const names: Record<string, string> = { picture: 'picture', note: 'note', object: 'object' };
  element.textContent = token === '[br/]' ? '↵' : token === '\t' ? '⇥' : mark && 'text' in mark ? mark.text || 'field' : names[mark?.kind ?? ''] ?? 'object';
  element.title = token === '[br/]' ? 'Line break' : token === '\t' ? 'Tab' : mark?.kind === 'field' ? 'Filled in by Word' : 'Stays in the document';
  return element;
}

export function toDom(atoms: readonly Atom[], marks: Marks): DocumentFragment {
  const fragment = document.createDocumentFragment();
  let parents: Array<{ id: string; node: Node }> = [];
  let formatted = null as { id: string; node: HTMLElement } | null;
  for (const atom of atoms) {
    let common = 0;
    while (common < parents.length && parents[common].id === atom.path[common]) common++;
    if (common < parents.length || common < atom.path.length) {
      formatted = null;
      parents = parents.slice(0, common);
      for (const id of atom.path.slice(common)) {
        const element = document.createElement('span');
        element.dataset.container = id;
        element.className = marks[id]?.kind === 'link' ? 'rounded-sm text-primary underline underline-offset-2' : marks[id]?.kind === 'inserted' ? 'rounded-sm border-b border-primary/60' : 'rounded-sm border-b border-dotted border-muted-foreground/50';
        (parents.at(-1)?.node ?? fragment).appendChild(element);
        parents.push({ id, node: element });
      }
    }
    if (!atom.text) continue;
    const place = parents.at(-1)?.node ?? fragment;
    if (formatted?.id !== atom.format) formatted = null;
    if (atom.format && !formatted) {
      const element = document.createElement('span');
      element.dataset.format = atom.format;
      look(element, marks[atom.format]);
      place.appendChild(element);
      formatted = { id: atom.format, node: element };
    }
    const target: Node = formatted?.node ?? place;
    if (atom.object) target.appendChild(chip(atom.text, marks));
    else if (target.lastChild?.nodeType === Node.TEXT_NODE) (target.lastChild as Text).data += atom.text;
    else target.appendChild(document.createTextNode(atom.text));
  }
  return fragment;
}

/** Reads what is on the screen. Elements a browser put in between count as the text they hold. */
export function fromDom(root: Node): Atom[] {
  const atoms: Atom[] = [];
  const walk = (node: Node, format: string | null, path: readonly string[]): void => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        // No break spaces stay: the editor keeps spaces as they are typed.
        for (const character of (child as Text).data.replace(/[\r\n\t]+/g, ' ')) atoms.push({ text: character, object: false, format, path });
      } else if (child instanceof HTMLElement) {
        const { token, format: ownFormat, container } = child.dataset;
        if (token !== undefined) { atoms.push({ text: token, object: true, format, path }); continue; }
        const before = atoms.length;
        const inside = container ? [...path, container] : path;
        walk(child, ownFormat ?? format, inside);
        if (container && atoms.length === before) atoms.push({ text: '', object: false, format: null, path: inside });
      }
    }
  };
  walk(root, null, []);
  return atoms;
}

// --- places ---------------------------------------------------------------------------------------

const length = (atoms: readonly Atom[]): number => atoms.filter((atom) => atom.text).length;

/** Characters and objects before a place in the drawn text. */
export function offsetIn(root: Node, node: Node, offset: number): number {
  const range = document.createRange();
  range.setStart(root, 0);
  range.setEnd(node, offset);
  return length(fromDom(range.cloneContents()));
}

/** The place in the drawn text after so many characters and objects. */
export function pointAt(root: Node, offset: number): { node: Node; offset: number } {
  let left = offset;
  let last: { node: Node; offset: number } = { node: root, offset: 0 };
  const walk = (node: Node): { node: Node; offset: number } | null => {
    for (const [index, child] of Array.from(node.childNodes).entries()) {
      if (child.nodeType === Node.TEXT_NODE) {
        const characters = [...(child as Text).data];
        if (left <= characters.length) return { node: child, offset: characters.slice(0, left).join('').length };
        left -= characters.length;
        last = { node: child, offset: (child as Text).data.length };
      } else if (child instanceof HTMLElement && child.dataset.token !== undefined) {
        if (left === 0) return { node, offset: index };
        left--;
        last = { node, offset: index + 1 };
        if (left === 0) return last;
      } else {
        const found = walk(child);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(root) ?? last;
}

// --- changes --------------------------------------------------------------------------------------

export function applyFormat(atoms: readonly Atom[], start: number, end: number, format: string | null): Atom[] {
  let at = 0;
  return atoms.map((atom) => {
    if (!atom.text) return atom;
    const inside = at >= start && at < end;
    at++;
    return inside ? { ...atom, format } : atom;
  });
}

const KEPT = /\[o\d+\/\]|\[br\/\]|\t/g;
const times = (text: string, item: string): number => text.split(item).length - 1;

/** Objects and links of the original that the text no longer has. */
export function missingFrom(source: string, text: string): string[] {
  const objects = [...new Set(source.match(KEPT))].flatMap((token) => Array<string>(Math.max(0, times(source, token) - times(text, token))).fill(token));
  const containers = [...new Set(Array.from(source.matchAll(/\[(h\d+)\]/g), (match) => match[1]))].filter((id) => !text.includes(`[${id}]`));
  return [...objects, ...containers];
}

/** Puts what is missing at the end, from where it can be moved. */
export function putBack(atoms: readonly Atom[], source: string): Atom[] {
  const original = parse(source);
  let result = [...atoms];
  for (const item of missingFrom(source, serialize(atoms))) {
    if (item.startsWith('h')) {
      // What stands in it and is still in the text must not come twice.
      const current = serialize(result);
      const words = original.filter((atom) => atom.path.includes(item) && (!atom.object || missingFrom(source, current).includes(atom.text)));
      result = [...result, { text: ' ', object: false, format: null, path: [] }, ...(words.length ? words : [{ text: '', object: false, format: null, path: [item] }])];
    } else if (missingFrom(source, serialize(result)).includes(item)) {
      result = [...result, { text: item, object: true, format: null, path: [] }];
    }
  }
  return result;
}

export function describeFormat(mark: Mark): string {
  if (mark.kind !== 'format') return '';
  const names = [mark.bold && 'bold', mark.italic && 'italic', mark.underline && 'underlined', mark.strike && 'struck through', mark.raised && 'raised', mark.lowered && 'lowered', mark.marked && 'marked', mark.color && 'coloured'].filter(Boolean);
  const text = names.length ? names.join(', ') : 'other style';
  return text[0].toUpperCase() + text.slice(1);
}
