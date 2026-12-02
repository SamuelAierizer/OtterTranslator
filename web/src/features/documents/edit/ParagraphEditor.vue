<script setup lang="ts">
/** One paragraph of a translation, to be corrected. */
import { BookPlus, RotateCcw } from '@lucide/vue';
import { computed, ref, shallowRef, watch } from 'vue';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Notice } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { Tip } from '@/components/ui/tooltip';
import TermDialog from '@/features/knowledge/TermDialog.vue';
import { api, messageOf } from '@/lib/api';
import { plural } from '@/lib/format';
import type { Paragraph } from '../model';
import { draftOf, dropDraft, keepDraft } from './drafts';
import { describeFormat, missingFrom, parse, putBack, serialize, type Marks } from './rich';
import RichEditor from './RichEditor.vue';
import RichText from './RichText.vue';

interface Opened extends Paragraph {
  revision: number;
  corrected: boolean;
  same: number;
  terms: Array<{ source: string; target: string; note: string }>;
  segments: Array<{ source: string; target: string | null; machine: string | null }>;
  marks: Marks;
}
export interface SaveAnswer { changed: number; paragraph: Paragraph }

const props = defineProps<{ jobId: string; position: number; /** Changes when the paragraph does. */ rev: unknown; languages: { from: string; to: string }; withSource?: boolean; autofocus?: boolean }>();
const emit = defineEmits<{ saved: [answer: SaveAnswer]; next: []; close: []; termAdded: [] }>();

const opened = shallowRef<Opened | null>(null);
const texts = ref<Array<string | null>>([]);
const problem = ref<string | null>(null);
const failed = ref<string | null>(null);
const saving = ref(false);
const everywhere = ref(false);
const path = computed(() => `/api/jobs/${props.jobId}/paragraphs/${props.position}`);

let turn = 0;
async function load(): Promise<void> {
  const mine = ++turn;
  failed.value = problem.value = null;
  try {
    const answer = await api<Opened>(path.value);
    if (mine !== turn) return;
    opened.value = answer;
    texts.value = draftOf(props.jobId, props.position) ?? answer.segments.map(({ target }) => target);
    everywhere.value = false;
  } catch (error) { if (mine === turn) failed.value = messageOf(error); }
}
watch(() => [props.jobId, props.position], () => { opened.value = null; void load(); }, { immediate: true });
watch(() => props.rev, () => { if (!saving.value) void load(); });

const dirty = computed(() => texts.value.some((value, i) => value !== opened.value?.segments[i]?.target));
function change(index: number, value: string): void {
  const before = opened.value?.segments[index].target ?? null;
  // A piece without a translation stays without one until something is typed.
  texts.value[index] = value === '' && before === null ? null : value;
  problem.value = null;
  if (dirty.value) keepDraft(props.jobId, props.position, texts.value); else dropDraft(props.jobId, props.position);
}
const missing = computed(() => (opened.value?.segments ?? []).map(({ source }, i) => (texts.value[i] === null ? [] : missingFrom(source, texts.value[i] ?? ''))));
const incomplete = computed(() => missing.value.some((list) => list.length > 0));
function restore(index: number): void {
  change(index, serialize(putBack(parse(texts.value[index] ?? ''), opened.value!.segments[index].source)));
}
function discard(): void {
  dropDraft(props.jobId, props.position);
  texts.value = opened.value?.segments.map(({ target }) => target) ?? [];
  problem.value = null;
}

async function act(request: () => Promise<SaveAnswer>): Promise<boolean> {
  saving.value = true;
  problem.value = null;
  try {
    const answer = await request();
    dropDraft(props.jobId, props.position);
    await load();
    emit('saved', answer);
    return true;
  } catch (error) {
    problem.value = messageOf(error);
    return false;
  } finally { saving.value = false; }
}
const canSave = computed(() => dirty.value && !incomplete.value && !saving.value);
const save = (): Promise<boolean> => act(() => api<SaveAnswer>(path.value, { method: 'PUT', body: { revision: opened.value?.revision, segments: texts.value, remember: false, everywhere: everywhere.value } }));
const undo = (): Promise<boolean> => act(() => api<SaveAnswer>(`${path.value}/edit`, { method: 'DELETE', body: { revision: opened.value?.revision } }));
async function saveAndGoOn(): Promise<void> {
  if (saving.value || incomplete.value) return;
  if (!dirty.value || await save()) emit('next');
}

/** Formats of the original that can be given to words of a piece. */
const formats = computed(() => (opened.value?.segments ?? []).map(({ source }) => [...new Set(Array.from(source.matchAll(/\[(f\d+)\]/g), (match) => match[1]))].map((id) => ({ id, name: describeFormat(opened.value!.marks[id] ?? { kind: 'format' }) }))));
const editors = ref<Array<InstanceType<typeof RichEditor>>>([]);
const active = ref(0);
function setFormat(index: number, id: string | null): void {
  if (!editors.value[index]?.format(id)) problem.value = 'Select the words first, then choose how they look.';
}

const adding = ref(false);
const picked = ref('');
function addTerm(): void {
  picked.value = getSelection()?.toString().trim() ?? '';
  adding.value = true;
}
</script>

<template>
  <div class="grid gap-2.5">
    <p v-if="failed" class="text-sm text-muted-foreground">{{ failed }}</p>
    <Skeleton v-else-if="!opened" class="h-11 rounded-lg" />
    <p v-else-if="!opened.editable" class="text-sm text-muted-foreground">This text can only be read: it was translated by an older version. Translate the document again to correct it here.</p>
    <template v-else>
      <div v-for="(segment, index) in opened.segments" :key="index" class="grid gap-1.5" :class="withSource && 'items-start gap-x-4 md:grid-cols-2'">
        <RichText v-if="withSource" :text="segment.source" :marks="opened.marks" class="px-1 py-2 text-[15px] leading-relaxed text-muted-foreground" :lang="languages.from" />
        <div class="grid gap-1.5">
          <div v-if="formats[index].length" class="flex flex-wrap items-center gap-1">
            <Tip v-for="format in formats[index]" :key="format.id" :text="`Make the selected words look like this: ${format.name}`"><button type="button" class="rounded-md border border-input px-1.5 py-0.5 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50" @mousedown.prevent @click="setFormat(index, format.id)">{{ format.name }}</button></Tip>
            <button type="button" class="rounded-md border border-input px-1.5 py-0.5 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50" @mousedown.prevent @click="setFormat(index, null)">Plain</button>
          </div>
          <RichEditor
            :ref="(editor) => { if (editor) editors[index] = editor as InstanceType<typeof RichEditor>; }" :text="texts[index] ?? ''" :marks="opened.marks" :lang="languages.to" :label="opened.segments.length > 1 ? `Translation, part ${index + 1}` : 'Translation'" placeholder="Type the translation"
            :autofocus="autofocus && index === 0" @change="change(index, $event)" @submit="saveAndGoOn" @leave="emit('close')" @focusin="active = index"
          />
          <p v-if="missing[index]?.length" class="flex flex-wrap items-center gap-2 text-[13px] text-check-foreground">
            Something of the original is missing: a link, picture, note or field. <Button variant="outline" size="sm" class="h-7" @click="restore(index)">Put back</Button>
          </p>
        </div>
      </div>

      <Notice v-if="problem" kind="error">{{ problem }}</Notice>

      <div v-if="opened.terms.length" class="flex flex-wrap items-center gap-1.5 text-[13px]">
        <span class="text-muted-foreground">Your terms:</span>
        <Tip v-for="term in opened.terms" :key="term.source" :text="term.note || 'Put it in at the cursor'"><button type="button" class="rounded-md bg-primary/10 px-1.5 py-0.5 text-primary outline-none hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring/50" @mousedown.prevent @click="editors[active]?.insert(term.target)">{{ term.source }} → {{ term.target }}</button></Tip>
      </div>

      <div class="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Checkbox v-if="opened.same" v-model="everywhere" :label="`Also change ${plural(opened.same, 'identical place')}`" />
        <p class="text-xs text-muted-foreground">Corrections apply to this document. Reuse in future documents is not available yet.</p>
        <div class="ml-auto flex flex-wrap items-center gap-1.5">
          <Button variant="ghost" size="sm" class="text-muted-foreground" @mousedown.prevent @click="addTerm"><BookPlus /> Add a term</Button>
          <Button v-if="dirty" variant="ghost" size="sm" @click="discard">Discard</Button>
          <Button v-else-if="opened.corrected" variant="ghost" size="sm" :disabled="saving" @click="undo"><RotateCcw /> Undo correction</Button>
          <Tip text="Ctrl + Enter saves and goes to the next paragraph"><Button size="sm" :disabled="!canSave" @click="save">Save</Button></Tip>
        </div>
      </div>
    </template>
    <TermDialog v-if="adding" v-model:open="adding" :languages="languages" :picked="picked" :source="opened?.source ?? ''" @added="load(); emit('termAdded')" />
  </div>
</template>
