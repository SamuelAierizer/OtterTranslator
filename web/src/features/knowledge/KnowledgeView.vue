<script setup lang="ts">
import { Download, Plus, Trash2, Upload } from '@lucide/vue';
import { computed, onMounted, ref, watch } from 'vue';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Island } from '@/components/ui/island';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { SelectField } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toast';
import { api, messageOf } from '@/lib/api';
import { plural } from '@/lib/format';
import { LANGUAGES } from '@/lib/languages';
import { useSubmit } from '@/lib/useSubmit';
import PageFrame from '@/shell/PageFrame.vue';
import { glossaries, glossariesError, refreshGlossaries, type Glossary, type Term } from './store';

const options = LANGUAGES.map(({ code, name }) => ({ value: code, label: name }));
const nameOf = (code: string): string => LANGUAGES.find((language) => language.code === code)?.name ?? code;

const selectedId = ref<string | null>(null);
const selected = computed<Glossary | null>(() => glossaries.value?.find((list) => list.id === selectedId.value) ?? null);
const terms = ref<Term[] | null>(null);
const problem = ref<string | null>(null);

async function loadTerms(): Promise<void> {
  terms.value = null;
  if (!selectedId.value) return;
  try { terms.value = await api<Term[]>(`/api/glossaries/${selectedId.value}/terms`); } catch (error) { problem.value = messageOf(error); }
}
onMounted(async () => { await refreshGlossaries(); selectedId.value ??= glossaries.value?.[0]?.id ?? null; });
watch(selectedId, () => { void loadTerms(); });
watch(glossaries, (lists) => { if (lists && !lists.some((list) => list.id === selectedId.value)) selectedId.value = lists[0]?.id ?? null; });

const name = ref('');
const from = ref('hu');
const to = ref('ro');
const creating = useSubmit(async () => {
  const made = await api<Glossary>('/api/glossaries', { method: 'POST', body: { name: name.value, from: from.value, to: to.value } });
  name.value = '';
  await refreshGlossaries();
  selectedId.value = made.id;
});

const source = ref('');
const target = ref('');
const wrong = ref('');
const checkOnly = ref(false);
const adding = useSubmit(async () => {
  await api(`/api/glossaries/${selectedId.value}/terms`, { method: 'POST', body: { source: source.value, target: target.value, wrong: wrong.value.split('|'), checkOnly: checkOnly.value } });
  source.value = target.value = wrong.value = '';
  await Promise.all([loadTerms(), refreshGlossaries()]);
});

async function removeTerm(term: Term): Promise<void> {
  try { await api(`/api/terms/${term.id}`, { method: 'DELETE' }); await Promise.all([loadTerms(), refreshGlossaries()]); } catch (error) { toast(messageOf(error), 'error'); }
}

const file = ref<HTMLInputElement | null>(null);
async function importFile(event: Event): Promise<void> {
  const chosen = (event.target as HTMLInputElement).files?.[0];
  (event.target as HTMLInputElement).value = '';
  if (!chosen || !selectedId.value) return;
  try {
    const result = await api<{ added: number; skipped: number }>(`/api/glossaries/${selectedId.value}/import`, { method: 'POST', body: { table: await chosen.text() } });
    toast(`${plural(result.added, 'word')} added${result.skipped ? `, ${result.skipped} skipped` : ''}.`);
    await Promise.all([loadTerms(), refreshGlossaries()]);
  } catch (error) { toast(messageOf(error), 'error'); }
}

const asking = ref(false);
async function removeList(): Promise<void> {
  try { await api(`/api/glossaries/${selectedId.value}`, { method: 'DELETE' }); await refreshGlossaries(); } catch (error) { toast(messageOf(error), 'error'); }
}
</script>

<template>
  <PageFrame title="Knowledge" description="Words that must be translated in a certain way. Lists apply to every document with the same languages, and the translation is checked for them.">
    <Notice v-if="glossariesError || problem" kind="error" class="mb-4">{{ glossariesError ?? problem }}</Notice>
    <div class="grid items-start gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <Island class="grid gap-4 p-4">
        <h2 class="text-sm font-semibold">Your lists</h2>
        <Skeleton v-if="!glossaries" class="h-16" />
        <p v-else-if="!glossaries.length" class="text-sm text-muted-foreground">No lists yet. Make the first one below.</p>
        <ul v-else class="grid gap-1">
          <li v-for="list in glossaries" :key="list.id">
            <button type="button" :aria-current="list.id === selectedId" class="w-full rounded-lg px-3 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/45 aria-[current=true]:bg-accent" @click="selectedId = list.id">
              <span class="block truncate font-medium">{{ list.name }}</span>
              <span class="text-[13px] text-muted-foreground">{{ nameOf(list.from_lang) }} → {{ nameOf(list.to_lang) }} · {{ plural(list.terms, 'word') }}</span>
            </button>
          </li>
        </ul>
        <form class="grid gap-3 border-t pt-4" @submit.prevent="creating.submit">
          <div class="grid gap-1.5"><Label for="list-name">New list</Label><Input id="list-name" v-model="name" required maxlength="80" placeholder="Name" /></div>
          <div class="grid grid-cols-2 gap-2"><SelectField v-model="from" label="From" :options="options" /><SelectField v-model="to" label="To" :options="options" /></div>
          <Notice v-if="creating.error.value" kind="error">{{ creating.error.value }}</Notice>
          <Button type="submit" variant="outline" :disabled="creating.busy.value || !name.trim() || from === to"><Plus /> Make list</Button>
        </form>
      </Island>

      <Island v-if="selected" class="grid gap-4 p-4">
        <div class="flex flex-wrap items-center gap-2">
          <h2 class="mr-auto text-sm font-semibold">{{ selected.name }}</h2>
          <input ref="file" type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" class="sr-only" aria-label="Import words from a table" @change="importFile" />
          <Button variant="outline" size="sm" @click="file?.click()"><Upload /> Import</Button>
          <Button as="a" :href="`/api/glossaries/${selected.id}/export`" download variant="outline" size="sm"><Download /> Export</Button>
          <Button variant="ghost" size="sm" aria-label="Delete this list" @click="asking = true"><Trash2 /></Button>
        </div>
        <p class="text-[13px] text-muted-foreground">Import a table with a word and its translation on each line (comma, semicolon or tab). Add wrong translations after them, separated by “|”, and they are replaced.</p>
        <form class="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end" @submit.prevent="adding.submit">
          <div class="grid gap-1.5"><Label for="t-source">Word</Label><Input id="t-source" v-model="source" required maxlength="400" /></div>
          <div class="grid gap-1.5"><Label for="t-target">Translation</Label><Input id="t-target" v-model="target" required maxlength="400" /></div>
          <div class="grid gap-1.5"><Label for="t-wrong">Wrong translations</Label><Input id="t-wrong" v-model="wrong" placeholder="a|b" /></div>
          <Button type="submit" variant="primary" :disabled="adding.busy.value || !source.trim() || !target.trim()">Add</Button>
        </form>
        <Notice v-if="adding.error.value" kind="error">{{ adding.error.value }}</Notice>
        <Skeleton v-if="!terms" class="h-24" />
        <p v-else-if="!terms.length" class="text-sm text-muted-foreground">This list has no words yet.</p>
        <ul v-else class="divide-y">
          <li v-for="term in terms" :key="term.id" class="flex items-center gap-3 py-2 text-sm">
            <span class="min-w-0 flex-1 truncate font-medium" :title="term.source">{{ term.source }}</span>
            <span class="min-w-0 flex-1 truncate" :title="term.target">{{ term.target }}</span>
            <span v-if="term.wrong.length" class="hidden min-w-0 flex-1 truncate text-[13px] text-muted-foreground sm:block" :title="term.wrong.join(', ')">not: {{ term.wrong.join(', ') }}</span>
            <Button variant="ghost" size="icon-sm" :aria-label="`Remove ${term.source}`" @click="removeTerm(term)"><Trash2 /></Button>
          </li>
        </ul>
      </Island>
    </div>
    <ConfirmDialog v-model:open="asking" title="Delete this list?" description="The words in it are removed. Documents already translated are not changed." action="Delete list" @confirm="removeList" />
  </PageFrame>
</template>
