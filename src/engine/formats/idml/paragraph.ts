/** IDML paragraphs use the shared canonical marker pipeline. Unknown subtrees stay opaque. */
import { XMLSerializer } from '@xmldom/xmldom';
import { BREAKS_KEY } from '../../canonical.js';
import { LOOSE_MARKER } from '../../judge.js';
import { markedUnit, type Unit } from '../../units.js';
import type { Issue } from '../../types.js';
import { elements } from '../xml.js';

const serializer = new XMLSerializer();
const nameOf = (node: any): string => node.localName ?? node.nodeName;

export function paragraphUnit(paragraph: any, blockId: string, partName: string, issues: Issue[], changed: () => void, covered: Set<unknown>): Unit {
  const styles = new Map<string, any>();
  const breaks: any[] = [];
  let formats = 0, objects = 0, links = 0;
  const finding = (node: any): void => {
    if (!(node.textContent ?? '').trim()) return;
    issues.push({ code: 'skipped-text', blockId, partName, source: (node.textContent ?? '').slice(0, 200), detail: `Text in unsupported IDML ${nameOf(node)} was preserved without translation.` });
  };
  const object = (entry: any): string => { const id = `o${++objects}`; styles.set(id, entry); return `[${id}/]`; };
  const read = (node: any): string => Array.from(node.childNodes).map((child: any): string => {
    if (child.nodeType !== 1) return child.nodeType === 3 ? (child.data.trim() ? object({ literal: child.data, kind: 'content' }) : '') : object({ node: child, kind: 'anchor' });
    const name = nameOf(child);
    if (name === 'Properties') return '';
    if (name === 'Content' && !child.attributes.length && Array.from(child.childNodes).every((item: any) => [3, 4].includes(item.nodeType))) {
      covered.add(child);
      return (child.textContent ?? '').replace(LOOSE_MARKER, (literal: string) => object({ literal, kind: 'content' }))
        // IDML control characters must travel as immutable objects.
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u0008\u000b-\u001f]/g, (literal: string) => object({ literal, kind: 'content' }));
    }
    if (name === 'CharacterStyleRange' || name === 'HyperlinkTextSource') {
      const id = name === 'CharacterStyleRange' ? `f${++formats}` : `h${++links}`;
      const template = child.cloneNode(false);
      for (const property of elements(child).filter((item) => nameOf(item) === 'Properties')) template.appendChild(property.cloneNode(true));
      styles.set(id, { template });
      return `[${id}]${read(child)}[/${id}]`;
    }
    if (name === 'Br') { breaks.push({ originalNode: child }); return '[br/]'; }
    // Tables, notes and anchored frames can contain separately translated paragraphs.
    if (!child.getElementsByTagName('ParagraphStyleRange').length) {
      finding(child);
      if (name === 'Content') covered.add(child);
      for (const content of Array.from(child.getElementsByTagName('Content'))) covered.add(content);
    }
    return object({ node: child, kind: 'object' });
  }).join('');
  const text = read(paragraph);
  if (breaks.length) styles.set(BREAKS_KEY, breaks);
  const unit = markedUnit({
    blockId, partName, kind: 'paragraph', text, styleMap: styles,
    shown: (id) => styles.get(id)?.literal ?? '',
    describe: (id) => id.startsWith('f') ? { kind: 'format' } : id.startsWith('h') ? { kind: 'link' } : styles.get(id)?.literal !== undefined ? { kind: 'text', text: styles.get(id).literal } : { kind: 'object' },
    put(result) {
      const copy = paragraph.cloneNode(false);
      for (const property of elements(paragraph).filter((item) => nameOf(item) === 'Properties')) copy.appendChild(property.cloneNode(true));
      const stack = [copy];
      let offset = 0, breakIndex = 0;
      const content = (value: string): void => {
        if (!value) return;
        const node = paragraph.ownerDocument.createElement('Content');
        node.appendChild(paragraph.ownerDocument.createTextNode(value));
        stack.at(-1)!.appendChild(node);
      };
      for (const match of result.matchAll(/\[(\/?)([fh]\d+)\]|\[(o\d+)\/\]|\[br\/\]/g)) {
        content(result.slice(offset, match.index));
        offset = match.index! + match[0].length;
        if (match[2]) {
          if (match[1]) stack.pop();
          else { const node = styles.get(match[2]).template.cloneNode(true); stack.at(-1)!.appendChild(node); stack.push(node); }
        } else if (match[3]) {
          const entry = styles.get(match[3]);
          if (entry.literal !== undefined) content(entry.literal);
          else stack.at(-1)!.appendChild(entry.node.cloneNode(true));
        } else stack.at(-1)!.appendChild(breaks[breakIndex++].originalNode.cloneNode(true));
      }
      content(result.slice(offset));
      // Build off-tree; no partial paragraph can escape on failure.
      serializer.serializeToString(copy);
      while (paragraph.firstChild) paragraph.removeChild(paragraph.firstChild);
      while (copy.firstChild) paragraph.appendChild(copy.firstChild);
      changed();
    },
  });
  const write = unit.write;
  unit.write = (texts, byHand) => {
    try {
      if (write(texts, byHand)) return true;
    } catch { /* Off-tree construction failed; keep the original paragraph. */ }
    issues.push({ code: 'kept-source', blockId, partName, source: unit.read(unit.segments).slice(0, 200), detail: 'IDML paragraph markers could not be reconstructed safely; the source paragraph was retained.' });
    return false;
  };
  return unit;
}
