<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import { Skeleton } from '@/components/ui/skeleton';
import type { PreviewStatus, SideState } from '../follow';
import type { Paragraph } from '../model';
import { pickAnchor, pickCell, pickPlace } from './highlight';
import PdfPane from './PdfPane.vue';
import { mapOffset, type Place, type Section } from './sync';

type Side = 'source' | 'result';
const props = defineProps<{ jobId: string; mode: 'both' | Side; status: PreviewStatus; translated: boolean; /** Corrections are not in the document yet. */ updating: boolean; paragraphs: Paragraph[]; selected: Paragraph | null; zoom: number; together: boolean }>();
const emit = defineEmits<{ select: [position: number] }>();

const sides = computed<Side[]>(() => (props.mode === 'both' ? ['source', 'result'] : [props.mode]));
const LABELS: Record<Side, string> = { source: 'Original', result: 'Translation' };

const places = shallowRef<Record<Side, Place[]>>({ source: [], result: [] });
const panes: Partial<Record<Side, InstanceType<typeof PdfPane>>> = {};
const keep = (side: Side, pane: unknown): void => { panes[side] = (pane as InstanceType<typeof PdfPane> | null) ?? undefined; };
/** The side the person is moving; the other one follows. */
const leading = ref<Side>('source');

const sections = shallowRef<Record<Side, Section[]>>({ source: [], result: [] });

function setPlaces(side: Side, list: Place[], parts: Section[] = []): void {
  places.value = { ...places.value, [side]: list };
  sections.value = { ...sections.value, [side]: parts };
}
function follow(side: Side, offset: number): void {
  if (!props.together || props.mode !== 'both' || side !== leading.value) return;
  const other: Side = side === 'source' ? 'result' : 'source';
  panes[other]?.scrollToOffset(mapOffset(places.value[side], places.value[other], offset));
}
const textOn = (side: Side, paragraph: Paragraph): string => (side === 'source' ? paragraph.source : paragraph.target) ?? '';
// --- sheets of a workbook ---------------------------------------------------------------------------

/** Sheets by their original names, with the names they have now. */
const sheetNames = computed(() => new Map(props.paragraphs.flatMap(({ kind, place, target }) => (kind === 'sheet' && place?.sheet !== undefined ? [[place.sheet, target ?? place.sheet] as const] : []))));
const otherSide = (side: Side): Side => (side === 'source' ? 'result' : 'source');
function ownSection(side: Side, sheet: string): number {
  const names = side === 'source' ? [sheet] : [sheetNames.value.get(sheet), sheet];
  return sections.value[side].findIndex(({ title }) => names.includes(title));
}
/** Both sides print the same sheets in the same order, whatever they are called. */
function sectionOf(side: Side, sheet: string | undefined): number | null {
  if (sheet === undefined) return null;
  const own = ownSection(side, sheet);
  if (own >= 0) return own;
  const other = ownSection(otherSide(side), sheet);
  return other >= 0 && sections.value.source.length === sections.value.result.length ? other : null;
}
/** The original name of the sheet on a page, from 1. */
function sheetAt(side: Side, page: number): string | null {
  const index = sections.value[side].findIndex(({ first, last }) => page - 1 >= first && page - 1 <= last);
  const names = new Set(props.paragraphs.flatMap(({ place }) => place?.sheet ?? []));
  return [...names].find((name) => sectionOf(side, name) === index) ?? null;
}

const highlight = (side: Side): { anchor: string | null; place: Paragraph['place']; text: string; section: number | null } | null => {
  const paragraph = props.selected;
  return paragraph && (paragraph.anchor || paragraph.place) ? { anchor: paragraph.anchor, place: paragraph.place, text: textOn(side, paragraph), section: sectionOf(side, paragraph.place?.sheet) } : null;
};
const byAnchor = computed(() => new Map(props.paragraphs.flatMap((paragraph) => (paragraph.anchor ? [[paragraph.anchor, paragraph] as const] : []))));
const hasPlaces = computed(() => props.paragraphs.some(({ place }) => place));
function pick(side: Side, hit: { anchors: string[]; text: string | null; page: number; x: number; y: number; at: number }): void {
  if (hasPlaces.value) {
    const sheet = sheetAt(side, hit.page);
    const found = sheet !== null ? pickCell(props.paragraphs, sheet, hit.text, hit.at, (paragraph) => textOn(side, paragraph)) : pickPlace(props.paragraphs, hit, (paragraph) => textOn(side, paragraph));
    if (found) emit('select', found.position);
    return;
  }
  const anchor = pickAnchor(hit.anchors, hit.text, (candidate) => {
    const paragraph = byAnchor.value.get(candidate);
    return paragraph && textOn(side, paragraph);
  });
  const found = anchor && byAnchor.value.get(anchor);
  if (found) emit('select', found.position);
}
const highlights = computed(() => ({ source: highlight('source'), result: highlight('result') }));

/** A new rendering of the result has a new address. */
const urls = computed(() => ({ source: `/api/jobs/${props.jobId}/preview/source.pdf`, result: `/api/jobs/${props.jobId}/preview/result.pdf?v=${props.status.version}` }));

const message = (side: Side, state: SideState): string => {
  if (side === 'result' && !props.translated) return 'The pages of the translation appear here when it is finished. Follow it in the text meanwhile.';
  return state === 'failed' ? 'These pages could not be displayed. Use the text, or download the document.' : 'Preparing the pages…';
};
</script>

<template>
  <div class="flex h-full min-h-0 divide-x">
    <template v-for="side in sides" :key="side">
      <PdfPane
        v-if="status[side] === 'ready'" :ref="(pane) => keep(side, pane)" :url="urls[side]" :updating="side === 'result' && (updating || status.updating)" :label="LABELS[side]" :zoom="zoom" :highlight="highlights[side]"
        @places="(list: Place[], parts: Section[]) => setPlaces(side, list, parts)" @move="follow(side, $event)" @pick="pick(side, $event)" @pointerenter="leading = side" @wheel.passive="leading = side" @touchstart.passive="leading = side" @focusin="leading = side"
      />
      <div v-else class="relative grid min-w-0 flex-1 place-items-center bg-desk p-6">
        <Skeleton v-if="status[side] !== 'failed' && (side === 'source' || translated)" class="absolute inset-4 mx-auto max-w-xl bg-card" />
        <p class="relative max-w-xs text-center text-sm text-muted-foreground" role="status">{{ message(side, status[side]) }}</p>
      </div>
    </template>
  </div>
</template>
