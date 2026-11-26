<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { Checkbox } from '@/components/ui/checkbox';
import { plural } from '@/lib/format';
import { glossaries, listsFor, refreshGlossaries } from './store';

const props = defineProps<{ languages: { from: string; to: string } }>();
/** The chosen lists; null means all that fit the languages. */
const model = defineModel<string[] | null>({ default: null });

onMounted(() => { if (!glossaries.value) void refreshGlossaries(); });
const lists = computed(() => listsFor(props.languages.from, props.languages.to));
const chosen = (id: string): boolean => model.value === null || model.value.includes(id);

function toggle(id: string, on: boolean): void {
  const ids = new Set(model.value ?? lists.value.map((list) => list.id));
  if (on) ids.add(id); else ids.delete(id);
  model.value = ids.size === lists.value.length ? null : [...ids];
}
</script>

<template>
  <fieldset v-if="lists.length" class="grid gap-2">
    <legend class="mb-1 text-[13px] font-medium">Your word lists</legend>
    <Checkbox v-for="list in lists" :key="list.id" :model-value="chosen(list.id)" :label="`${list.name} (${plural(list.terms, 'word')})`" @update:model-value="toggle(list.id, $event)" />
  </fieldset>
</template>
