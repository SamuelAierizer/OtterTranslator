<script setup lang="ts">
/** Original and translation paragraph by paragraph. Fills in while the document is translated. */
import { computed, nextTick, ref, watch } from 'vue';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { Skeleton } from '@/components/ui/skeleton';
import { draftOf } from './edit/drafts';
import ParagraphEditor, { type SaveAnswer } from './edit/ParagraphEditor.vue';
import { checkCode, groupsOf, kindName, type Check, type Paragraph } from './model';

const props = defineProps<{
  paragraphs: Paragraph[];
  checks: Check[];
  selected: number | null;
  /** The text is still being read. */
  reading?: boolean;
  jobId?: string;
  languages?: { from: string; to: string };
  /** Whether the chosen paragraph opens for correcting. */
  correctable?: boolean;
}>();
const emit = defineEmits<{ select: [position: number]; saved: [answer: SaveAnswer]; next: []; close: []; termAdded: [] }>();

const query = ref('');
const only = ref<'all' | 'checks' | 'edited'>('all');
/** Drawn so far; more are added when the end comes into view. */
const PART = 120;
const drawn = ref(PART);

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const byPosition = computed(() => {
  const map = new Map<number, Check[]>();
  for (const check of props.checks) {
    if (check.checked || !check.paragraph) continue;
    const list = map.get(check.paragraph.position);
    if (list) list.push(check); else map.set(check.paragraph.position, [check]);
  }
  return map;
});
const hasEdited = computed(() => props.paragraphs.some(({ state }) => state === 'edited'));
const filters = computed(() => [
  { value: 'all' as const, label: 'All' }, ...(byPosition.value.size ? [{ value: 'checks' as const, label: 'To check' }] : []), ...(hasEdited.value ? [{ value: 'edited' as const, label: 'Corrected' }] : []),
]);
watch(filters, (list) => { if (!list.some(({ value }) => value === only.value)) only.value = 'all'; });
const found = computed(() => {
  const words = plain(query.value.trim());
  return props.paragraphs.filter((paragraph) => (only.value === 'all' || (only.value === 'checks' ? byPosition.value.has(paragraph.position) : paragraph.state === 'edited') || paragraph.position === props.selected)
    && (!words || plain(paragraph.source).includes(words) || plain(paragraph.target ?? '').includes(words)));
});
const shown = computed(() => found.value.slice(0, drawn.value));
watch([query, only], () => { drawn.value = PART; });

const scroller = ref<HTMLElement | null>(null);
function onScroll(): void {
  const element = scroller.value;
  if (element && element.scrollTop + element.clientHeight > element.scrollHeight - 800 && drawn.value < found.value.length) drawn.value += PART;
}
/** A paragraph that was clicked here is in view already. */
let clicked: number | null = null;
function choose(position: number): void {
  clicked = position;
  emit('select', position);
}
async function reveal(position: number | null): Promise<void> {
  if (position === null) return;
  const own = clicked === position;
  clicked = null;
  if (!found.value.some((paragraph) => paragraph.position === position)) { query.value = ''; only.value = 'all'; }
  await nextTick();
  const index = found.value.findIndex((paragraph) => paragraph.position === position);
  if (index >= drawn.value) drawn.value = index + PART;
  await nextTick();
  scroller.value?.querySelector(`[data-paragraph="${position}"]`)?.scrollIntoView?.({ block: own ? 'nearest' : 'center' });
}
watch(() => props.selected, (position) => void reveal(position), { immediate: true });

const isOpen = (paragraph: Paragraph): boolean => Boolean(props.correctable && props.jobId && props.languages && paragraph.editable && paragraph.position === props.selected);
const isDraft = (paragraph: Paragraph): boolean => Boolean(props.jobId && draftOf(props.jobId, paragraph.position));

const LOOK: Record<string, string> = { heading: 'text-[17px] font-semibold', header: 'text-muted-foreground', footer: 'text-muted-foreground', note: 'text-[13px]', comment: 'text-[13px] italic' };
const groups = computed(() => groupsOf(shown.value));
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="flex flex-wrap items-center gap-2 border-b px-4 py-2">
      <Input v-model="query" aria-label="Find in text" placeholder="Find in both languages" class="h-8 max-w-64 text-sm" />
      <Segmented v-if="filters.length > 1" v-model="only" label="Paragraphs" :options="filters" />
      <p v-if="correctable && paragraphs.length" class="ml-auto text-[13px] text-muted-foreground max-md:hidden">{{ paragraphs.some(({ editable }) => editable) ? 'Click a paragraph to correct it.' : 'Translated by an older version: translate it again to correct it here.' }}</p>
    </div>
    <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto" @scroll.passive="onScroll">
      <p v-if="!paragraphs.length && reading" class="px-6 py-12 text-center text-sm text-muted-foreground" role="status">Reading the document…</p>
      <p v-else-if="!paragraphs.length" class="px-6 py-12 text-center text-sm text-muted-foreground">There is no text to show for this document. Use the pages, or download it.</p>
      <p v-else-if="!found.length" class="px-6 py-12 text-center text-sm text-muted-foreground">Nothing found.</p>
      <template v-for="(paragraph, index) in shown" :key="paragraph.position">
      <p v-if="groups[index]" data-group class="sticky top-0 z-10 border-b bg-muted px-5 py-1.5 text-xs font-semibold text-muted-foreground">{{ groups[index] }}</p>
      <div
        :data-paragraph="paragraph.position" :data-state="paragraph.state" :data-selected="paragraph.position === selected"
        class="group grid cursor-default gap-x-8 gap-y-1.5 border-b border-border/60 border-l-[3px] border-l-transparent px-5 py-3 text-[15px] leading-relaxed transition-colors hover:bg-accent/40 data-[selected=true]:border-l-primary data-[selected=true]:bg-accent/70 md:grid-cols-2"
        @click="choose(paragraph.position)"
      >
        <div class="min-w-0 break-words whitespace-pre-wrap text-muted-foreground" :class="LOOK[paragraph.kind]"><span v-if="kindName(paragraph)" class="mr-2 align-[1px] text-[11px] font-medium tracking-wide text-muted-foreground/80">{{ kindName(paragraph) }}</span>{{ paragraph.source }}</div>
        <div v-if="isOpen(paragraph)" class="min-w-0 cursor-auto" @click.stop>
          <ParagraphEditor :job-id="jobId!" :position="paragraph.position" :rev="`${paragraph.state}${paragraph.target}`" :languages="languages!" autofocus @saved="emit('saved', $event)" @next="emit('next')" @close="emit('close')" @term-added="emit('termAdded')" />
          <div v-if="byPosition.get(paragraph.position)" class="mt-2 flex flex-wrap gap-1"><Badge v-for="check in byPosition.get(paragraph.position)" :key="check.key" data-check :variant="checkCode(check.code).tone" :title="check.detail">{{ checkCode(check.code).label }}</Badge></div>
        </div>
        <div v-else class="min-w-0 break-words whitespace-pre-wrap" :class="LOOK[paragraph.kind]">
          <Skeleton v-if="paragraph.target === null" class="mt-1.5 h-4" :style="{ width: `${35 + (paragraph.position * 37) % 55}%` }" />
          <template v-else>{{ paragraph.target }}</template>
          <div v-if="['kept', 'edited'].includes(paragraph.state) || isDraft(paragraph) || byPosition.get(paragraph.position)" class="mt-1.5 flex flex-wrap gap-1 text-base font-normal">
            <Badge v-if="isDraft(paragraph)" variant="check">Not saved</Badge>
            <Badge v-if="paragraph.state === 'edited'" variant="primary">Corrected</Badge>
            <Badge v-if="paragraph.state === 'kept' && !byPosition.get(paragraph.position)?.some(({ code }) => code === 'kept-source')" variant="kept">Not translated</Badge>
            <Badge v-for="check in byPosition.get(paragraph.position)" :key="check.key" data-check :variant="checkCode(check.code).tone" :title="check.detail">{{ checkCode(check.code).label }}</Badge>
          </div>
        </div>
      </div>
      </template>
    </div>
  </div>
</template>
