/** Loads rendered documents. pdf.js is large, so it comes only when a page is shown. */
// The compatible build: the other one needs browsers from this year.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { TextPiece } from './highlight';
import { layoutPages, placesFrom, sectionsFrom, type PageLayout, type Place, type Section } from './sync';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
export const PAGE_GAP = 14;

export interface LoadedPdf {
  pages: PDFPageProxy[];
  layout: PageLayout;
  places: Place[];
  /** Sheets of a workbook. */
  sections: Section[];
  close: () => void;
}

export async function loadPdf(url: string): Promise<LoadedPdf> {
  const task = pdfjs.getDocument({ url, useWasm: false, disableAutoFetch: true });
  const pdf: PDFDocumentProxy = await task.promise;
  const pages = await Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)));
  const layout = layoutPages(pages.map((page) => { const { width, height } = page.getViewport({ scale: 1 }); return { width, height }; }), PAGE_GAP);
  const byRef = new Map(pages.map((page, index) => [`${page.ref?.num} ${page.ref?.gen}`, index]));
  const destinations = await pdf.getDestinations() as unknown;
  const entries = destinations instanceof Map ? [...destinations as Map<string, unknown>] : Object.entries(destinations as Record<string, unknown>);
  const outline = (await pdf.getOutline() as Array<{ title: string; dest: unknown }> | null) ?? [];
  const pageOf = (dest: unknown): number | null => { const ref = Array.isArray(dest) ? dest[0] as { num: number; gen: number } | null : null; return ref ? byRef.get(`${ref.num} ${ref.gen}`) ?? null : null; };
  return {
    pages, layout,
    sections: sectionsFrom(outline.map(({ title, dest }) => ({ title, page: pageOf(dest) })), pages.length),
    places: placesFrom(entries, layout, ({ num, gen }) => byRef.get(`${num} ${gen}`) ?? -1),
    close: () => { void task.destroy(); },
  };
}

/** The text of a page with its places, from the page's top left. */
export async function textPieces(page: PDFPageProxy, height: number): Promise<TextPiece[]> {
  const { items } = await page.getTextContent();
  return items.flatMap((item): TextPiece[] => ('str' in item && item.str.trim()
    ? [{ text: item.str, x: item.transform[4] as number, y: height - (item.transform[5] as number), width: item.width, height: item.height || Math.abs(item.transform[3] as number) }] : []));
}

/** Draws a page. Returns how to stop. */
export function drawPage(page: PDFPageProxy, canvas: HTMLCanvasElement, scale: number): { done: Promise<void>; cancel: () => void } {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const viewport = page.getViewport({ scale: scale * ratio });
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const task = page.render({ canvas, viewport });
  return { done: task.promise.catch((error: unknown) => { if ((error as Error).name !== 'RenderingCancelledException') throw error; }), cancel: () => task.cancel() };
}
