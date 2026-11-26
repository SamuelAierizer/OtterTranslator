import type { Document } from '@xmldom/xmldom';
import { DOMParser } from '@xmldom/xmldom';
import { BREAKS_KEY } from '../../canonical.js';
import { LOOSE_MARKER } from '../../judge.js';
import { TranslationBlock } from '../../types.js';

/** Formatting a reader cannot see: which dictionary checks the run. */
const PROOFING = new Set(['w:lang', 'w:noProof']);

const elements = (node: any): any[] => (Array.from(node.childNodes) as any[]).filter((child) => child.nodeType === 1);
const runProperties = (run: any): any => elements(run).find((child) => child.nodeName === 'w:rPr') ?? null;

/** Run formatting as text, leaving out what a reader cannot see. */
function visibleFormat(rPr: any): string {
  return rPr ? elements(rPr).filter((child) => !PROOFING.has(child.nodeName)).map((child) => child.toString().trim()).join('') : '';
}

/** Run children that `normalizeParagraph` knows how to carry across when merging two runs. */
const MERGEABLE_RUN_CHILDREN = new Set(['w:rPr', 'w:t', 'w:br', 'w:cr', 'w:tab', 'w:noBreakHyphen', 'w:softHyphen']);

/** Inline elements that hold runs of the paragraph. Their text belongs to the sentence. */
export const CONTAINERS = new Set(['w:hyperlink', 'w:ins', 'w:moveTo', 'w:smartTag', 'w:sdt', 'w:fldSimple', 'w:customXml', 'w:bdo', 'w:dir']);

/** Zero-width marks: they have no place in the line, so they need not travel through translation. */
const ANCHOR_ELEMENT = /^w:(?:bookmark|perm|commentRange|moveFromRange|moveToRange|customXml(?:Ins|Del|MoveFrom|MoveTo)Range)(?:Start|End)$/;
const ANCHOR_RUN_CHILDREN = new Set(['w:rPr', 'w:fldChar', 'w:instrText', 'w:commentReference', 'w:annotationRef']);

/** Fields whose result is data, not language, even when it has letters. */
const DATA_FIELDS = new Set(['MERGEFIELD', 'FORMTEXT', 'FORMCHECKBOX', 'FORMDROPDOWN', 'DATE', 'TIME', 'CREATEDATE', 'SAVEDATE', 'PRINTDATE', 'SEQ', 'PAGE',
  'NUMPAGES', 'SECTIONPAGES', 'PAGEREF', 'AUTHOR', 'FILENAME', 'USERNAME', 'SYMBOL', 'EQ', 'BARCODE', 'DISPLAYBARCODE', 'ADVANCE']);

const isDataField = (instruction: string, resultHasLetters: boolean): boolean =>
  !resultHasLetters || DATA_FIELDS.has(instruction.trim().split(/[\s\\]/)[0].toUpperCase());

/** Whether the nodes show text with letters. Deleted and moved-away text does not count. */
function showsLetters(nodes: any[]): boolean {
  return nodes.some((node) => (node.nodeName === 'w:t' ? /\p{L}/u.test(node.textContent)
    : node.nodeType === 1 && node.nodeName !== 'w:del' && node.nodeName !== 'w:moveFrom' && showsLetters(elements(node))));
}

/** Text that would be read as a marker, in any spelling that translations are repaired from. */
const LITERAL_MARKER = new RegExp(LOOSE_MARKER.source, 'gi');

/** Line-break elements. Both are carried through translation as `[br/]`. */
function isBreak(node: any): boolean {
  return node.nodeName === 'w:br' || node.nodeName === 'w:cr';
}

/**
 * An original break element, in `[br/]` order under `BREAKS_KEY`. The tag itself carries no id, so
 * the N-th `[br/]` in a translation is rebuilt from the N-th original break; that keeps page/column
 * breaks (`w:type`) and `w:cr` from collapsing into plain line breaks.
 */
export interface BreakInfo {
  /** Clone of the original `w:br` / `w:cr` element. */
  node: any;
  /**
   * Formatting of the run the break came from, when that formatting is not already carried by an
   * enclosing `[fN]` tag (i.e. a break alone in its own formatted run). Null otherwise.
   */
  rPr: any | null;
  /** Page and column breaks: the text on either side is translated on its own. */
  boundary: boolean;
}

/**
 * Key in a block's styleMap telling that the paragraph has hyphen elements, which are letters
 * (U+2011, U+00AD) in the canonical text. Without it those letters are ordinary text.
 */
export const HYPHENS_KEY = '__hyphens';

/** Word's bookkeeping inside a paragraph that has no meaning for the reader or for Word's layout. */
function removeNoise(parent: any): void {
  for (const child of elements(parent)) {
    if (child.nodeName === 'w:proofErr') {
      parent.removeChild(child);
    } else if (child.nodeName === 'w:r') {
      const content = elements(child);
      for (const item of content) if (item.nodeName === 'w:lastRenderedPageBreak') child.removeChild(item);
      if (elements(child).every((item) => item.nodeName === 'w:rPr')) parent.removeChild(child);
      else isolateFieldPieces(child);
    } else if (CONTAINERS.has(child.nodeName) || child.nodeName === 'w:sdtContent') {
      removeNoise(child);
    }
  }
}

/** Word may pack a whole field and the text around it into one run. Gives each piece its own run. */
function isolateFieldPieces(run: any): void {
  const content = elements(run).filter((child) => child.nodeName !== 'w:rPr');
  if (content.length < 2 || !content.some((child) => child.nodeName === 'w:fldChar' || child.nodeName === 'w:instrText')) return;
  const rPr = runProperties(run);
  for (const child of content) {
    const own = run.cloneNode(false);
    if (rPr) own.appendChild(rPr.cloneNode(true));
    own.appendChild(child);
    run.parentNode.insertBefore(own, run);
  }
  run.parentNode.removeChild(run);
}

/**
 * Merge adjacent runs in a paragraph that look the same, after removing bookkeeping marks.
 * This resolves the "split runs" issue common in DOCX.
 *
 * The merge must keep the reading order of the absorbed run's content: its text, breaks and tabs
 * are appended after everything already in the current run. Text is only folded into an existing
 * `w:t` when that `w:t` is the current run's last child; otherwise text would jump ahead of a
 * break, e.g. "Line one<br/>" + "Line two" must not become "Line oneLine two<br/>".
 */
export function normalizeParagraph(wpNode: any): void {
  removeNoise(wpNode);
  mergeRuns(wpNode);
}

function mergeRuns(parent: any): void {
  let current: any = null;
  let format = '';
  for (const child of Array.from(parent.childNodes) as any[]) {
    if (child.nodeName !== 'w:r') {
      if (CONTAINERS.has(child.nodeName) || child.nodeName === 'w:sdtContent') mergeRuns(child);
      // Whitespace between elements is not content and does not separate runs.
      if (child.nodeType === 1) current = null;
      continue;
    }
    const content = elements(child);
    if (!content.every((item) => MERGEABLE_RUN_CHILDREN.has(item.nodeName))) { current = null; continue; }
    const rPr = runProperties(child);
    const childFormat = visibleFormat(rPr);
    if (!current || childFormat !== format) { current = child; format = childFormat; continue; }

    // "Do not check spelling" must not spread to text that is checked.
    const currentRPr = runProperties(current);
    if (currentRPr && !elements(rPr ?? { childNodes: [] }).some((item) => item.nodeName === 'w:noProof')) {
      for (const item of elements(currentRPr)) if (item.nodeName === 'w:noProof') currentRPr.removeChild(item);
    }
    for (const item of content) {
      if (item.nodeName === 'w:rPr') continue;
      const last = current.lastChild as any;
      if (item.nodeName === 'w:t' && last && last.nodeName === 'w:t') {
        last.textContent = last.textContent + item.textContent;
        // Joined text can gain leading/trailing spaces that Word would otherwise strip.
        last.setAttribute('xml:space', 'preserve');
      } else {
        current.appendChild(item);
      }
    }
    parent.removeChild(child);
  }
}

/** Two texts one after the other; what looks the same in both is one stretch. */
function joinFormatted(before: string, after: string): string {
  const end = before.slice(-16).match(/\[\/(f\d+)\]$/)?.[1];
  return end && after.startsWith(`[${end}]`) ? before.slice(0, -end.length - 3) + after.slice(end.length + 2) : before + after;
}

/** Whether a kept node has no place in the line of text. */
function isAnchor(node: any): boolean {
  if (ANCHOR_ELEMENT.test(node.nodeName)) return true;
  if (node.nodeName !== 'w:r' && node.nodeName !== 'w:drawing' && node.nodeName !== 'w:pict' && node.nodeName !== 'mc:AlternateContent') return false;
  const content = node.nodeName === 'w:r' ? elements(node).filter((child) => child.nodeName !== 'w:rPr') : [node];
  return content.every((child) => {
    if (ANCHOR_RUN_CHILDREN.has(child.nodeName)) return true;
    if (child.nodeName === 'w:drawing') return elements(child).some((item) => item.localName === 'anchor');
    if (child.nodeName === 'w:pict') {
      return elements(child).some((item) => /position:\s*absolute/.test(item.getAttribute('style') ?? ''));
    }
    if (child.localName === 'AlternateContent') {
      const choice = elements(child).find((item) => item.localName === 'Choice') ?? child;
      return elements(choice).length > 0 && elements(choice).every((item) => isAnchor(item));
    }
    return false;
  });
}

/** A complex field among siblings: where it ends, its separator, and its code. */
function findField(siblings: any[], start: number): { end: number; separator: number; instruction: string } | null {
  const type = (node: any): string | null => (node.nodeName === 'w:r'
    ? elements(node).find((child) => child.nodeName === 'w:fldChar')?.getAttribute('w:fldCharType') ?? null : null);
  if (type(siblings[start]) !== 'begin') return null;
  let depth = 0;
  let separator = -1;
  let instruction = '';
  for (let i = start; i < siblings.length; i++) {
    const found = type(siblings[i]);
    if (found === 'begin') depth++;
    else if (found === 'separate' && depth === 1) separator = i;
    else if (found === 'end' && --depth === 0) return { end: i, separator, instruction };
    else if (separator < 0 && depth === 1 && siblings[i].nodeName === 'w:r') {
      instruction += elements(siblings[i]).filter((child) => child.nodeName === 'w:instrText').map((child) => child.textContent).join('');
    }
  }
  return null;
}

/**
 * Serialize a paragraph node (w:p) into a tagged string and a style metadata map.
 */
export function serializeParagraph(wpNode: any): { text: string; styleMap: Map<string, any> } {
  normalizeParagraph(wpNode);

  const styleMap = new Map<string, any>();
  const breaks: BreakInfo[] = [];
  const counters = { container: 1, object: 1 };
  /** Ids by look. */
  const formats = new Map<string, string>();

  function preserve(node: any, nodes: any[] = [node]): string {
    const id = `o${counters.object++}`;
    // Retain the live nodes: nested text-box paragraphs are updated before these are cloned.
    styleMap.set(id, { nodeName: 'preserved-run', originalNode: node, originalNodes: nodes, kind: nodes.length === 1 && isAnchor(node) ? 'anchor' : 'content' });
    return `[${id}/]`;
  }

  /** Serializes siblings, treating a complete complex field as one thing. */
  function processList(siblings: any[]): string {
    let text = '';
    // A field that starts here and ends elsewhere must not be searched for again from each of its pieces.
    for (let i = 0; i < siblings.length; i++) {
      const node = siblings[i];
      const found = node.nodeName === 'w:r' ? findField(siblings, i) : null;
      if (!found) { text = joinFormatted(text, processElement(node)); continue; }
      const result = found.separator < 0 ? [] : siblings.slice(found.separator + 1, found.end);
      if (isDataField(found.instruction, showsLetters(result))) {
        text += preserve(node, siblings.slice(i, found.end + 1));
      } else {
        const id = `h${counters.container++}`;
        styleMap.set(id, { nodeName: 'complex-field', before: siblings.slice(i, found.separator + 1), after: [siblings[found.end]] });
        text += `[${id}]${processList(result)}[/${id}]`;
      }
      i = found.end;
    }
    return text;
  }

  function processElement(node: any): string {
    const nodeName = node.nodeName;
    if (nodeName === 'w:r') return processRun(node);
    if (nodeName === 'w:fldSimple' && isDataField(node.getAttribute('w:instr') ?? '', showsLetters(elements(node)))) return preserve(node);
    if (CONTAINERS.has(nodeName)) return processContainer(node, nodeName);
    if (nodeName === 'w:pPr') return '';
    return node.nodeType === 1 ? preserve(node) : '';
  }

  function processRun(rNode: any): string {
    const runChildren = elements(rNode);
    const has = (...names: string[]): boolean => runChildren.some((n) => names.includes(n.nodeName));
    const hasText = runChildren.some((n) => n.nodeName === 'w:t' && n.textContent.length > 0) || has('w:noBreakHyphen', 'w:softHyphen');
    const hasTab = has('w:tab');
    if (!hasText && !runChildren.some(isBreak) && !hasTab) return preserve(rNode);

    const rPr = runProperties(rNode);
    const hasSignificantFormatting = rPr && elements(rPr).some((n) => n.nodeName !== 'w:lang');
    // A break-only run is emitted untagged, so an extra [fN] pair doesn't have to survive the
    // translator just for a break; its formatting travels with the break instead.
    const wrapInFormatTag = (hasText || hasTab) && hasSignificantFormatting;
    const breakRPr = !wrapInFormatTag && hasSignificantFormatting ? rPr : null;

    let runContent = '';
    let pending = '';
    // Text is collected first: a literal "[f1]" may be spread over several w:t elements.
    const flush = (): void => {
      let from = 0;
      for (const match of pending.matchAll(LITERAL_MARKER)) {
        const tag = preserve(rNode);
        styleMap.get(tag.slice(1, -2)).literal = match[0];
        styleMap.get(tag.slice(1, -2)).kind = 'content';
        runContent += pending.slice(from, match.index) + tag;
        from = match.index + match[0].length;
      }
      runContent += pending.slice(from);
      pending = '';
    };
    for (const runChild of runChildren) {
      if (runChild.nodeName === 'w:t') { pending += runChild.textContent; continue; }
      if (runChild.nodeName === 'w:noBreakHyphen' || runChild.nodeName === 'w:softHyphen') {
        pending += runChild.nodeName === 'w:softHyphen' ? '\u00ad' : '\u2011';
        styleMap.set(HYPHENS_KEY, true);
        continue;
      }
      flush();
      if (isBreak(runChild)) {
        breaks.push({
          node: (runChild as any).cloneNode(true),
          rPr: breakRPr ? (breakRPr as any).cloneNode(true) : null,
          boundary: /^(?:page|column)$/.test((runChild as any).getAttribute('w:type') ?? ''),
        });
        runContent += '[br/]';
      } else if (runChild.nodeName === 'w:tab') {
        runContent += '\t';
      } else if (runChild.nodeName !== 'w:rPr') {
        const fragment = rNode.cloneNode(false);
        if (rPr) fragment.appendChild(rPr.cloneNode(true));
        const tag = preserve(runChild);
        styleMap.get(tag.slice(1, -2)).wrapper = fragment;
        runContent += tag;
      }
    }
    flush();

    if (wrapInFormatTag) {
      const look = elements(rPr).filter((child) => child.nodeName !== 'w:lang').map((child) => child.toString().trim()).sort().join('');
      const styleId = formats.get(look) ?? `f${formats.size + 1}`;
      if (!formats.has(look)) styleMap.set(styleId, rPr.cloneNode(true));
      formats.set(look, styleId);
      return `[${styleId}]${runContent}[/${styleId}]`;
    }
    return runContent;
  }

  function processContainer(cNode: any, containerType: string): string {
    const containerId = `h${counters.container++}`;
    const children = elements(cNode);
    // Property children (w:sdtPr, w:customXmlPr…) come back as they are; the rest is content.
    const properties = children.filter((child) => /^w:(?:sdtPr|sdtEndPr|customXmlPr|smartTagPr)$/.test(child.nodeName));
    const wrapper = children.find((child) => child.nodeName === 'w:sdtContent');
    styleMap.set(containerId, {
      nodeName: containerType,
      template: cNode.cloneNode(false),
      attributes: Object.fromEntries((Array.from(cNode.attributes) as any[]).map((attribute) => [attribute.name, attribute.value])),
      // Live, like preserved nodes: dropdown choices in them are translated before the rebuild.
      properties,
      contentTemplate: wrapper?.cloneNode(false),
    });
    const content = (wrapper ? elements(wrapper) : children.filter((child) => !properties.includes(child)))
      .flatMap((child) => (child.nodeName === 'w:p' ? elements(child) : [child]));
    return `[${containerId}]${processList(content)}[/${containerId}]`;
  }

  const taggedText = processList(elements(wpNode));

  if (breaks.length > 0) styleMap.set(BREAKS_KEY, breaks);

  return {
    text: taggedText,
    styleMap
  };
}

/**
 * Extract all blocks (paragraphs with text) from a DOM object
 */
export function extractBlocksFromDOM(dom: Document, partName: string): TranslationBlock[] {
  const blocks: TranslationBlock[] = [];
  // Snapshot the list once. getElementsByTagName returns a *live* list: after any DOM change (run
  // merging changes nearly every paragraph) reading it again re-walks the whole document, which
  // made extraction quadratic. Serializing never adds or removes paragraphs, so a snapshot sees
  // exactly the same paragraphs in the same order.
  const paragraphs = Array.from(dom.getElementsByTagName('w:p'));

  for (let i = 0; i < paragraphs.length; i++) {
    const wpNode = paragraphs[i];
    const { text, styleMap } = serializeParagraph(wpNode);

    // Only process paragraphs that contain some translatable text. Breaks and the container tags
    // around them are not text: a paragraph holding just a page break, or a link around a break,
    // is left untouched rather than sent to the provider.
    if (text.replace(/\[br\/\]|\[\/?[fh]\d+\]|\[o\d+\/\]/g, '').trim().length > 0) {
      blocks.push({
        id: `${partName}_p_${i}`,
        partName,
        text,
        styleMap,
        wpNode // Keep reference to original node to update later
      });
    }
  }

  return blocks;
}
