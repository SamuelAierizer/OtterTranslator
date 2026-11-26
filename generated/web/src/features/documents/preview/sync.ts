/** Where paragraphs are in a rendered document, and how two documents scroll together. Units: points. */

export interface Place {
  anchor: string;
  /** From the top of the whole document. */
  offset: number;
  x: number;
  page: number;
}

export interface PageBox { width: number; height: number; top: number }
export interface PageLayout { pages: PageBox[]; width: number; height: number }

export function layoutPages(sizes: Array<{ width: number; height: number }>, gap: number): PageLayout {
  let top = 0;
  const pages = sizes.map(({ width, height }) => {
    const page = { width, height, top };
    top += height + gap;
    return page;
  });
  return { pages, width: Math.max(0, ...sizes.map(({ width }) => width)), height: Math.max(0, top - gap) };
}

/** Reads the anchors out of a PDF's named destinations. PDF counts from the bottom of the page. */
export function placesFrom(destinations: Iterable<[string, unknown]>, layout: PageLayout, pageOf: (ref: { num: number; gen: number }) => number): Place[] {
  const found = new Map<string, { offset: number; x: number; page: number }>();
  for (const [name, destination] of destinations) {
    if (!Array.isArray(destination) || (destination[1] as { name?: string } | undefined)?.name !== 'XYZ') continue;
    const page = pageOf(destination[0] as { num: number; gen: number });
    const box = layout.pages[page];
    if (!box) continue;
    found.set(name, { page, x: Number(destination[2]) || 0, offset: box.top + box.height - (Number(destination[3]) || 0) });
  }
  return [...found]
    .map(([anchor, place]) => ({ anchor, ...place }))
    .sort((a, b) => a.offset - b.offset);
}

/** Pairs of offsets of paragraphs that are in both documents, increasing on both sides. */
function commonPoints(from: Place[], to: Place[]): Array<[number, number]> {
  const target = new Map(to.map((place) => [place.anchor, place.offset]));
  const points: Array<[number, number]> = [];
  const candidates = from.flatMap((place): Array<[number, number]> => (target.has(place.anchor) ? [[place.offset, target.get(place.anchor)!]] : []))
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const point of candidates) {
    const last = points.at(-1);
    // Columns, tables and notes put paragraphs side by side; what would lead back is left out.
    if (!last || (point[0] > last[0] && point[1] > last[1])) points.push(point);
  }
  return points;
}

/** The offset in the other document that shows the same text. */
export function mapOffset(from: Place[], to: Place[], offset: number): number {
  const points = commonPoints(from, to);
  if (!points.length) return offset;
  const next = points.findIndex(([at]) => at > offset);
  if (next === 0) return offset - points[0][0] + points[0][1];
  const [startFrom, startTo] = points.at(next === -1 ? -1 : next - 1)!;
  if (next === -1) return offset - startFrom + startTo;
  const [endFrom, endTo] = points[next];
  return startTo + (offset - startFrom) / (endFrom - startFrom) * (endTo - startTo);
}

/** The paragraph at a height: the last one that starts at or above it. */
export function anchorAt(places: Place[], offset: number): string | null {
  let found = places[0]?.anchor ?? null;
  for (const place of places) {
    if (place.offset > offset) break;
    found = place.anchor;
  }
  return found;
}

/** A part of a rendered document with a name: a sheet of a workbook. Pages count from 0. */
export interface Section { title: string; first: number; last: number }

export function sectionsFrom(outline: Array<{ title: string; page: number | null }>, pages: number): Section[] {
  const starts = outline.flatMap(({ title, page }) => (page === null ? [] : [{ title, page }]));
  return starts.map(({ title, page }, i) => ({ title, first: page, last: Math.max(page, (starts[i + 1]?.page ?? pages) - 1) }));
}
