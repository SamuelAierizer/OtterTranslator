<script setup lang="ts">
import { useElementSize } from '@vueuse/core';
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { Skeleton } from '@/components/ui/skeleton';
import type { Place as SlidePlace } from '../model';
import { highlightEverywhere, highlightInBox, highlightRects, type Rect } from './highlight';
import { loadPdf, textPieces, type LoadedPdf } from './pdf';
import PdfPage from './PdfPage.vue';
import type { Place, Section } from './sync';

const props = defineProps<{ url: string; label: string; zoom: number; updating?: boolean; highlight: { anchor: string | null; place: SlidePlace | null; text: string; /** Which sheet of a workbook, from 0. */ section: number | null } | null }>();
const emit = defineEmits<{ places: [places: Place[], sections: Section[]]; move: [offset: number]; pick: [hit: { anchors: string[]; text: string | null; /** From 1, and points from its top left corner. */ page: number; x: number; y: number; /** How far along the words, from 0 to 1. */ at: number }] }>();

const PADDING = 14;
const scroller = ref<HTMLElement | null>(null);
const { width, height } = useElementSize(scroller);
const pdf = shallowRef<LoadedPdf | null>(null);
const failed = ref(false);
const top = ref(0);

const scale = computed(() => {
  const pageWidth = pdf.value?.layout.width;
  return pageWidth && width.value ? Math.max(0.1, (width.value - 2 * PADDING) / pageWidth * props.zoom) : 1;
});
/** Pages in view and one on each side; the rest is only space. */
const visible = computed(() => (pdf.value?.layout.pages ?? []).flatMap((page, index) => {
  const start = page.top * scale.value + PADDING;
  const end = start + page.height * scale.value;
  return end > top.value - height.value && start < top.value + 2 * height.value ? [{ page, index, start }] : [];
}));
const pageNumber = computed(() => {
  const middle = (top.value + height.value / 2 - PADDING) / scale.value;
  return 1 + Math.max(0, (pdf.value?.layout.pages ?? []).findLastIndex((page) => page.top <= middle));
});

/** Where the eye rests: a third down. Documents are kept together there. */
const EYE = 0.33;
const toOffset = (scrollTop: number): number => (scrollTop + height.value * EYE - PADDING) / scale.value;
function onScroll(): void {
  top.value = scroller.value?.scrollTop ?? 0;
  emit('move', toOffset(top.value));
}
function scrollToOffset(offset: number, smooth = false): void {
  scroller.value?.scrollTo({ top: offset * scale.value + PADDING - height.value * EYE, behavior: smooth ? 'smooth' : 'instant' });
}
defineExpose({ scrollToOffset, offset: () => toOffset(top.value) });

let wanted = 0;
watch(() => props.url, async (url) => {
  const turn = ++wanted;
  failed.value = false;
  try {
    const loaded = await loadPdf(url);
    if (turn !== wanted) { loaded.close(); return; }
    // The pages that were there stay until the new ones can be shown, at the same place.
    const before = pdf.value;
    pdf.value = loaded;
    before?.close();
    emit('places', loaded.places, loaded.sections);
  } catch (error) {
    // Nobody waits for it any more, for instance because the document was deleted.
    if (turn !== wanted) return;
    console.warn('Pages could not be loaded', error);
    if (!pdf.value) failed.value = true;
  }
}, { immediate: true });
onBeforeUnmount(() => { wanted++; pdf.value?.close(); });

// Changing the size keeps what is in view in view.
watch(scale, async (now, before) => {
  // The top stays the top.
  if (!before || !scroller.value || top.value < 2) return;
  const offset = (top.value + height.value * EYE - PADDING) / before;
  await nextTick();
  scrollToOffset(offset);
});

let shown: string | null = null;
const rects = shallowRef<{ page: number; rects: Rect[] } | null>(null);
/** Where a paragraph starts, by what the slide or the rendered pages say. */
function locate(loaded: LoadedPdf, { anchor, place }: { anchor: string | null; place: SlidePlace | null }): { page: number; offset: number; x: number } | null {
  const box = place && loaded.layout.pages[place.page - 1];
  if (place && box) return { page: place.page - 1, offset: box.top + (place.box?.y ?? 0), x: place.box?.x ?? 0 };
  return (anchor && loaded.places.find((item) => item.anchor === anchor)) || null;
}
/** Pages of a sheet that are looked through for a text. */
const MOST_PAGES = 40;
async function findInSheet(loaded: LoadedPdf, section: number | null, text: string): Promise<{ page: number; rects: Rect[] } | null> {
  const range = section === null ? undefined : loaded.sections[section];
  for (let page = range?.first ?? 0; range && page <= Math.min(range.last, range.first + MOST_PAGES); page++) {
    const found = highlightEverywhere(await textPieces(loaded.pages[page], loaded.layout.pages[page].height), text);
    if (found.length) return { page, rects: found };
  }
  return range ? { page: range.first, rects: [] } : null;
}
/** The lines to mark, and where to scroll. */
async function linesFor(loaded: LoadedPdf, highlight: NonNullable<typeof props.highlight>): Promise<{ page: number; rects: Rect[]; offset: number } | null> {
  const { place, text } = highlight;
  if (place?.sheet !== undefined) {
    const found = await findInSheet(loaded, highlight.section, text);
    return found && { ...found, offset: loaded.layout.pages[found.page].top + (found.rects[0]?.y ?? 0) };
  }
  const start = locate(loaded, highlight);
  if (!start) return null;
  const box = loaded.layout.pages[start.page];
  const pieces = await textPieces(loaded.pages[start.page], box.height);
  // Speaker notes belong to a slide but do not stand on it.
  const rects = place ? (place.box ? highlightInBox(pieces, place.box, text) : []) : highlightRects(pieces, { x: start.x, top: start.offset - box.top }, text);
  return { page: start.page, rects, offset: start.offset };
}
watch([() => props.highlight, pdf], async ([highlight, loaded]) => {
  rects.value = null;
  if (!highlight) shown = null;
  const found = highlight && loaded && await linesFor(loaded, highlight);
  if (!found || !highlight || props.highlight !== highlight || pdf.value !== loaded) return;
  rects.value = { page: found.page, rects: found.rects };
  // New pages of the same document do not move what someone is looking at.
  const key = JSON.stringify([highlight.anchor, highlight.place, highlight.section]);
  if (key !== shown) scrollToOffset(found.offset, true);
  shown = key;
}, { immediate: true });

/** What someone clicked: the words there, and the paragraphs that start above, the nearest first. */
async function onClick(event: MouseEvent): Promise<void> {
  const area = scroller.value?.firstElementChild?.getBoundingClientRect();
  const loaded = pdf.value;
  if (!area || !loaded) return;
  const y = (event.clientY - area.top - PADDING) / scale.value;
  const page = loaded.layout.pages.findLastIndex((item) => item.top <= y);
  const box = loaded.layout.pages[page];
  if (!box) return;
  const x = (event.clientX - area.left) / scale.value - (area.width / scale.value - box.width) / 2;
  const pieces = await textPieces(loaded.pages[page], box.height);
  const hit = pieces.find((piece) => x >= piece.x - 2 && x <= piece.x + piece.width + 2 && y - box.top <= piece.y + 4 && y - box.top >= piece.y - piece.height - 2);
  const anchors = loaded.places.filter((place) => place.page === page && place.offset <= y + 2).sort((a, b) => b.offset - a.offset || b.x - a.x).map(({ anchor }) => anchor);
  emit('pick', { anchors, text: hit?.text ?? null, page: page + 1, x, y: y - box.top, at: hit ? Math.min(1, Math.max(0, (x - hit.x) / (hit.width || 1))) : 0 });
}
</script>

<template>
  <div class="relative min-h-0 min-w-0 flex-1">
    <div ref="scroller" tabindex="0" :aria-label="label" role="region" class="size-full overflow-auto bg-desk outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset" @scroll.passive="onScroll">
      <div v-if="pdf" class="relative mx-auto" :style="{ height: `${pdf.layout.height * scale + 2 * PADDING}px`, width: `${pdf.layout.width * scale + 2 * PADDING}px` }" @click="onClick">
        <div v-for="{ page, index, start } in visible" :key="index" class="absolute left-1/2 -translate-x-1/2" :style="{ top: `${start}px`, width: `${page.width * scale}px`, height: `${page.height * scale}px` }">
          <PdfPage :page="pdf.pages[index]" :number="index + 1" :scale="scale" :rects="rects?.page === index ? rects.rects : []" />
        </div>
      </div>
      <p v-else-if="failed" class="px-6 py-16 text-center text-sm text-muted-foreground">The pages could not be loaded.</p>
      <div v-else class="p-4"><Skeleton class="mx-auto aspect-[1/1.41] max-h-full w-full max-w-xl bg-card" /></div>
    </div>
    <div class="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
      <span v-if="pdf" class="rounded-full bg-foreground/80 px-2.5 py-1 text-xs text-background tabular-nums">{{ label }} · {{ pageNumber }} / {{ pdf.pages.length }}<template v-if="updating"> · updating…</template></span>
    </div>
  </div>
</template>
