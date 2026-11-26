/** Size and spacing of text on a slide: presentation, master, layout, shape and paragraph, each overruling the one before. */
import type { Document } from '@xmldom/xmldom';
import { all, child, elements, number } from '../xml.js';
import { EMU, isMeta, isTitle, placeholderOf, type Geometry } from './geometry.js';

/** A share of the font size, or points. */
type Spacing = { share: number } | { points: number };
export interface TextLook { size: number; line: Spacing; before: Spacing; after: Spacing; indent: number }

const STANDARD: TextLook = { size: 18, line: { share: 1 }, before: { points: 0 }, after: { points: 0 }, indent: 0 };

function spacing(properties: any, name: string): Spacing | null {
  const node = child(properties, name);
  const share = number(child(node, 'a:spcPct'), 'val');
  const points = number(child(node, 'a:spcPts'), 'val');
  return share !== null ? { share: share / 100_000 } : points !== null ? { points: points / 100 } : null;
}

function apply(look: TextLook, properties: any): TextLook {
  if (!properties) return look;
  const size = number(child(properties, 'a:defRPr'), 'sz');
  const indent = number(properties, 'marL');
  return {
    size: size === null ? look.size : size / 100,
    line: spacing(properties, 'a:lnSpc') ?? look.line,
    before: spacing(properties, 'a:spcBef') ?? look.before,
    after: spacing(properties, 'a:spcAft') ?? look.after,
    indent: indent === null ? look.indent : indent * EMU,
  };
}

export class TextStyles {
  private defaults: any;

  constructor(presentation: Document) {
    this.defaults = all(presentation, 'p:defaultTextStyle')[0] ?? null;
  }

  /** Style lists that apply to a shape, the weakest first. */
  private lists(shape: any, geometry: Geometry): any[] {
    const chain = geometry.chain(shape);
    const ph = chain.map(placeholderOf).find(Boolean);
    const master = geometry.master && all(geometry.master, 'p:txStyles')[0];
    const style = ph && master ? child(master, isTitle(ph.type) ? 'p:titleStyle' : isMeta(ph.type) ? 'p:otherStyle' : 'p:bodyStyle') : null;
    const own = [...chain].reverse().map((item) => child(elements(item).find((part) => /:txBody$/.test(part.nodeName)), 'a:lstStyle'));
    return [this.defaults, style, ...own].filter(Boolean);
  }

  /** The look of each paragraph of a shape. */
  of(shape: any, geometry: Geometry): (paragraph: any) => TextLook {
    const lists = this.lists(shape, geometry);
    return (paragraph) => {
      const pPr = child(paragraph, 'a:pPr');
      const level = (number(pPr, 'lvl') ?? 0) + 1;
      return apply(lists.reduce((look, list) => apply(apply(look, child(list, 'a:defPPr')), child(list, `a:lvl${level}pPr`)), STANDARD), pPr);
    };
  }
}
