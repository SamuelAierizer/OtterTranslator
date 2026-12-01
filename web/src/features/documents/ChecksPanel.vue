<script setup lang="ts">
import { Check as CheckIcon, ChevronDown, ChevronUp, CircleCheck, Undo2 } from '@lucide/vue';
import { computed, nextTick, ref, watch } from 'vue';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tip } from '@/components/ui/tooltip';
import { checkCode, REMEDIES, type Check, type IssueCode, type Remedy } from './model';

const props = defineProps<{ checks: Check[]; selected: string | null }>();
const emit = defineEmits<{ select: [check: Check]; check: [check: Check, checked: boolean]; remedy: [targets: string[], apply: boolean] }>();

const kind = ref<IssueCode | null>(null);
const withChecked = ref(false);
const open = computed(() => props.checks.filter(({ checked }) => !checked));
const kinds = computed(() => {
  const counts = new Map<IssueCode, number>();
  for (const { code } of open.value) counts.set(code, (counts.get(code) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
});
watch(kinds, (list) => { if (kind.value && !list.some(([code]) => code === kind.value)) kind.value = null; });
const shown = computed(() => (withChecked.value ? props.checks : open.value).filter(({ code }) => !kind.value || code === kind.value));
/** What can be done about several places at once. */
const offers = computed(() => (Object.keys(REMEDIES) as Remedy[]).flatMap((remedy) => {
  const places = shown.value.filter((check) => check.remedy === remedy && !check.applied).map(({ target, blockId }) => target ?? blockId);
  return places.length > 1 ? [{ remedy, places }] : [];
}));
function step(by: 1 | -1): void {
  const index = shown.value.findIndex(({ key }) => key === props.selected);
  const start = index < 0 && by < 0 ? 0 : index;
  const next = shown.value[(start + by + shown.value.length) % shown.value.length];
  if (next) emit('select', next);
}
const list = ref<HTMLElement | null>(null);
watch(() => props.selected, async () => {
  await nextTick();
  list.value?.querySelector('[aria-pressed=true]')?.scrollIntoView?.({ block: 'nearest' });
});
</script>

<template>
  <div class="flex min-h-0 flex-col">
    <div v-if="!open.length" class="px-5 py-8 text-center text-sm">
      <CircleCheck class="mx-auto size-7 text-primary" />
      <p class="mt-2.5 font-medium">{{ checks.length ? 'Everything is checked' : 'Nothing stands out' }}</p>
      <p v-if="!checks.length" class="mt-1 text-muted-foreground">Everything was translated. Have a quick look through the pages all the same.</p>
    </div>
    <div v-else class="flex items-center justify-between gap-2 pr-3 pl-5">
      <slot><span /></slot>
      <div class="flex shrink-0">
        <Button variant="ghost" size="icon-sm" aria-label="Previous place" @click="step(-1)"><ChevronUp /></Button>
        <Button variant="ghost" size="icon-sm" aria-label="Next place" @click="step(1)"><ChevronDown /></Button>
      </div>
    </div>
    <div v-if="kinds.length > 1" class="flex flex-wrap gap-1 px-3.5 pb-2">
      <button type="button" :aria-pressed="!kind" class="rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:bg-muted aria-pressed:text-foreground" @click="kind = null">All {{ open.length }}</button>
      <button v-for="[code, amount] in kinds" :key="code" type="button" :aria-pressed="kind === code" class="rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:bg-muted aria-pressed:text-foreground" @click="kind = code">{{ checkCode(code).label }} {{ amount }}</button>
    </div>
    <div v-if="offers.length" class="grid gap-1 px-4 pb-2">
      <Button v-for="offer in offers" :key="offer.remedy" variant="outline" size="sm" @click="emit('remedy', offer.places, true)">{{ REMEDIES[offer.remedy] }} in all {{ offer.places.length }}</Button>
    </div>
    <ul v-if="shown.length" ref="list" class="grid min-h-0 grid-cols-[minmax(0,1fr)] content-start gap-1 overflow-y-auto px-2 pb-3">
      <li v-for="check in shown" :key="check.key" class="group relative">
        <button type="button" :aria-pressed="check.key === selected" class="w-full rounded-lg px-3 py-2.5 text-left transition-colors outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/45 aria-pressed:bg-accent" :class="check.checked && 'opacity-60'" @click="emit('select', check)">
          <Badge :variant="check.checked ? 'neutral' : checkCode(check.code).tone">{{ checkCode(check.code).label }}</Badge>
          <span v-if="check.source" class="mt-1.5 line-clamp-2 block text-[13px] leading-snug break-words">{{ check.source }}</span>
          <span class="mt-1 block text-xs leading-snug break-words text-muted-foreground">{{ check.detail }}</span>
        </button>
        <Button v-if="check.remedy" variant="link" size="sm" class="-mt-1 mb-1 ml-3 h-6 px-0 text-xs" @click="emit('remedy', [check.target ?? check.blockId], !check.applied)">{{ check.applied ? 'Undo' : REMEDIES[check.remedy] }}</Button>
        <Tip :text="check.checked ? 'Not checked yet' : 'This is fine: mark as checked'" side="left">
          <button type="button" :aria-label="check.checked ? 'Not checked yet' : 'Mark as checked'" class="absolute top-1.5 right-1.5 grid size-7 place-items-center rounded-md text-muted-foreground outline-none hover:bg-card hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/50" @click="emit('check', check, !check.checked)"><component :is="check.checked ? Undo2 : CheckIcon" class="size-4" /></button>
        </Tip>
      </li>
    </ul>
    <div v-if="checks.length > open.length" class="px-4 pb-3"><button type="button" class="rounded-md text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50" @click="withChecked = !withChecked">{{ withChecked ? 'Hide checked' : `Show ${checks.length - open.length} checked` }}</button></div>
  </div>
</template>
