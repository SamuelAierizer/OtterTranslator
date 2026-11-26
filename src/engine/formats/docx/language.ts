/** Marks text with its language, so that Word checks it with the right dictionary. */
import type { Document } from '@xmldom/xmldom';
import { officeLanguage } from '../languages.js';

const W_NAMESPACE = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

/** Elements that must come after w:lang inside w:rPr. */
const AFTER_LANG = new Set(['w:eastAsianLayout', 'w:specVanish', 'w:oMath', 'w:ins', 'w:del', 'w:moveFrom', 'w:moveTo', 'w:rPrChange']);

const elements = (node: any): any[] => (Array.from(node.childNodes) as any[]).filter((child) => child.nodeType === 1);
const child = (node: any, name: string): any => elements(node).find((item) => item.nodeName === name) ?? null;

function setLanguage(rPr: any, language: string): void {
  let lang = child(rPr, 'w:lang');
  if (!lang) {
    lang = rPr.ownerDocument.createElementNS(W_NAMESPACE, 'w:lang');
    rPr.insertBefore(lang, elements(rPr).find((item) => AFTER_LANG.has(item.nodeName)) ?? null);
  }
  lang.setAttributeNS(W_NAMESPACE, 'w:val', language);
}

/** The runs of a paragraph, without those of paragraphs inside its text boxes. */
function runsOf(node: any): any[] {
  return elements(node).flatMap((item) => (item.nodeName === 'w:r' ? [item] : item.nodeName === 'w:p' ? [] : runsOf(item)));
}

export interface LanguageMarks {
  /** Call for each paragraph after its text is in place. */
  mark(paragraph: any, translated: boolean): void;
}

/**
 * Switches the document's default language and styles from `from` to `to`. Runs then only need a
 * mark of their own when they had one, or when they stay in the source language.
 */
export function switchLanguage(styles: Document | null, from: string, to: string): LanguageMarks {
  const target = officeLanguage(to);
  let source = officeLanguage(from);
  const primary = (code: string | null): string => (code ?? '').split('-')[0].toLowerCase();

  if (styles) {
    const defaults = styles.getElementsByTagName('w:rPrDefault')[0] as any;
    for (const lang of Array.from(styles.getElementsByTagName('w:lang')) as any[]) {
      const value = lang.getAttribute('w:val');
      if (primary(value) !== primary(from)) continue;
      // Keep the variant the document used, e.g. en-GB, for text that stays.
      if (defaults && lang.parentNode?.parentNode === defaults) source = value;
      lang.setAttributeNS(W_NAMESPACE, 'w:val', target);
    }
    const rPr = defaults && child(defaults, 'w:rPr');
    if (rPr) setLanguage(rPr, target);
    else styles = null; // nothing to inherit from
  }
  const inherits = styles !== null;

  return {
    mark(paragraph, translated): void {
      for (const run of runsOf(paragraph)) {
        if (!elements(run).some((item) => item.nodeName === 'w:t')) continue;
        let rPr = child(run, 'w:rPr');
        const marked = Boolean(rPr && child(rPr, 'w:lang')?.getAttribute('w:val'));
        if (translated ? !marked && inherits : marked) continue;
        if (!rPr) {
          rPr = run.ownerDocument.createElementNS(W_NAMESPACE, 'w:rPr');
          run.insertBefore(rPr, run.firstChild);
        }
        setLanguage(rPr, translated ? target : source);
      }
    },
  };
}
