<script setup lang="ts">
import { ArrowRight, BookOpen, Check, Download, FileText, Languages, Pencil, Plus, Search, Trash2, Upload } from '@lucide/vue';
import { computed, onMounted, ref, watch } from 'vue';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Island } from '@/components/ui/island';
import { Label } from '@/components/ui/label';
import { SelectField } from '@/components/ui/select';
import { Notice } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toast';
import { api, messageOf } from '@/lib/api';
import { plural } from '@/lib/format';
import { languageName } from '@/lib/languages';
import PageFrame from '@/shell/PageFrame.vue';
import CreateListDialog from './CreateListDialog.vue';
import EditTermDialog from './EditTermDialog.vue';
import ImportWordsDialog from './ImportWordsDialog.vue';
import RememberedCorrections from './RememberedCorrections.vue';
import { glossaries, glossariesError, refreshGlossaries, type Glossary, type Term } from './store';

const selectedId = ref<string | null>(null);
const selected = computed<Glossary | null>(() => glossaries.value?.find((list) => list.id === selectedId.value) ?? null);
const terms = ref<Term[] | null>(null);
const problem = ref<string | null>(null);
const query = ref('');
const normalize = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
const found = computed(() => {
  const words = normalize(query.value.trim());
  return (terms.value ?? []).filter((term) => normalize([term.source, term.target, term.note, ...term.wrong].join(' ')).includes(words));
});
let request = 0;
async function loadTerms(): Promise<void> {
  const id = selectedId.value;
  const turn = ++request;
  terms.value = null; problem.value = null;
  if (!id) return;
  try {
    const answer = await api<Term[]>(`/api/glossaries/${id}/terms`);
    if (turn === request) terms.value = answer;
  } catch (error) { if (turn === request) problem.value = messageOf(error); }
}
onMounted(refreshGlossaries);
watch(selectedId, () => { query.value = ''; void loadTerms(); });
watch(glossaries, (lists) => { if (lists && !lists.some((list) => list.id === selectedId.value)) selectedId.value = lists[0]?.id ?? null; }, { immediate: true });

const creating = ref(false);
const editing = ref(false);
const importing = ref(false);
const edited = ref<Term | null>(null);
const asking = ref(false);
const removing = ref<Term | null>(null);
const removingOpen = ref(false);
function askRemove(term: Term): void { removing.value = term; removingOpen.value = true; }
function edit(term: Term | null = null): void { edited.value = term; editing.value = true; }
async function changed(): Promise<void> { await Promise.all([loadTerms(), refreshGlossaries()]); }
async function removeTerm(): Promise<void> {
  const term = removing.value;
  if (!term) return;
  try { await api(`/api/terms/${term.id}`, { method: 'DELETE' }); await changed(); toast('Term removed.'); } catch (error) { toast(messageOf(error), 'error'); }
  removing.value = null;
}
async function removeList(): Promise<void> {
  try { await api(`/api/glossaries/${selectedId.value}`, { method: 'DELETE' }); await refreshGlossaries(); toast('Word list deleted.'); } catch (error) { toast(messageOf(error), 'error'); }
}
</script>

<template>
  <PageFrame title="Knowledge" description="Your preferred translations, ready for the next document.">
    <template v-if="glossaries?.length" #actions><Button variant="primary" @click="creating = true"><Plus /> New word list</Button></template>
    <Notice v-if="glossariesError" kind="error" class="mb-4"><span>{{ glossariesError }}</span><Button variant="outline" size="sm" class="ml-3" @click="refreshGlossaries">Try again</Button></Notice>

    <div v-if="glossaries === null && !glossariesError" class="grid gap-4" aria-label="Loading word lists" aria-busy="true"><Skeleton class="h-64 w-full" /></div>

    <template v-else-if="glossaries?.length === 0">
      <Island class="overflow-hidden">
        <div class="grid items-center gap-10 p-6 sm:p-10 xl:grid-cols-[1.1fr_1fr]">
          <div>
            <span class="inline-flex size-12 items-center justify-center rounded-lg bg-accent text-primary"><BookOpen class="size-6" /></span>
            <h2 class="mt-6 max-w-md text-3xl leading-tight font-medium tracking-tight sm:text-4xl">Keep the words that matter consistent.</h2>
            <p class="mt-4 max-w-prose text-base leading-relaxed text-muted-foreground">Names, specialist words and familiar phrases deserve the right translation. Save your preferences in a word list and use them across documents.</p>
            <Button variant="primary" size="lg" class="mt-6" @click="creating = true"><Plus /> Create your first word list</Button>
            <p class="mt-3 text-sm text-muted-foreground">Have a spreadsheet of terms? You can import it as CSV after creating a list.</p>
          </div>
          <div class="rounded-lg border bg-background p-5 sm:p-6">
            <div class="flex items-center gap-2 text-sm font-medium"><Languages class="size-4 text-primary" /> A word list in practice</div>
            <p class="mt-1 text-xs text-muted-foreground">Example: Hungarian → Romanian</p>
            <div class="mt-6 grid gap-4 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
              <div><p class="text-xs text-muted-foreground">Original phrase</p><p class="mt-2 text-base font-medium">éves jelentés</p></div>
              <ArrowRight class="size-4 text-muted-foreground max-sm:rotate-90" />
              <div><p class="text-xs text-muted-foreground">Preferred translation</p><p class="mt-2 text-base font-medium text-primary">raport anual</p></div>
            </div>
            <div class="mt-6 flex items-start gap-2 border-t pt-4 text-sm leading-relaxed text-muted-foreground"><Check class="mt-0.5 size-4 shrink-0 text-primary" /><p>A saved preference helps guide translation and gives you a term to check in the result.</p></div>
          </div>
        </div>
      </Island>
      <div class="mt-6 grid gap-6 px-1 sm:grid-cols-3">
        <div class="flex gap-3"><Languages class="mt-1 size-5 shrink-0 text-primary" /><div><h3 class="text-sm font-semibold">Choose the languages</h3><p class="mt-1 text-sm leading-relaxed text-muted-foreground">Each list has a source and a translation language.</p></div></div>
        <div class="flex gap-3"><BookOpen class="mt-1 size-5 shrink-0 text-primary" /><div><h3 class="text-sm font-semibold">Add what you know</h3><p class="mt-1 text-sm leading-relaxed text-muted-foreground">Enter terms one at a time or import a CSV table.</p></div></div>
        <div class="flex gap-3"><FileText class="mt-1 size-5 shrink-0 text-primary" /><div><h3 class="text-sm font-semibold">Use it in your next document</h3><p class="mt-1 text-sm leading-relaxed text-muted-foreground">Matching lists are available when you translate. Existing files stay unchanged.</p></div></div>
      </div>
    </template>

    <div v-else-if="glossaries?.length" class="grid items-start gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
      <div class="grid gap-1.5 lg:hidden"><Label for="word-list-choice">Word list</Label><SelectField id="word-list-choice" :model-value="selectedId ?? ''" label="Word list" :options="glossaries.map((list) => ({ value: list.id, label: `${list.name} (${list.terms})` }))" @update:model-value="selectedId = $event" /></div>
      <aside aria-label="Word lists" class="hidden rounded-lg border bg-card p-3 lg:block">
        <h2 class="px-2 pt-1 pb-3 text-sm font-semibold">Word lists <span class="ml-1 font-normal text-muted-foreground">{{ glossaries.length }}</span></h2>
        <ul class="grid max-h-96 gap-1 overflow-y-auto lg:max-h-none">
          <li v-for="list in glossaries" :key="list.id">
            <button type="button" :aria-pressed="list.id === selectedId" class="w-full rounded-lg border border-transparent px-3 py-3 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary/20 aria-pressed:bg-accent" @click="selectedId = list.id">
              <span class="block break-words text-sm font-medium">{{ list.name }}</span>
              <span class="mt-1 block text-xs text-muted-foreground">{{ languageName(list.from_lang) }} → {{ languageName(list.to_lang) }}</span>
              <span class="mt-2 block text-xs text-muted-foreground">{{ plural(list.terms, 'term') }}</span>
            </button>
          </li>
        </ul>
      </aside>

      <Island v-if="selected" class="min-w-0 overflow-hidden">
        <header class="flex flex-wrap items-start justify-between gap-4 border-b p-5 sm:p-6">
          <div class="min-w-0"><h2 class="break-words text-xl font-medium">{{ selected.name }}</h2><p class="mt-1 text-sm text-muted-foreground">{{ languageName(selected.from_lang) }} → {{ languageName(selected.to_lang) }}<span class="mx-2" aria-hidden="true">/</span>{{ plural(selected.terms, 'term') }}</p></div>
          <div class="flex flex-wrap gap-2">
            <Button variant="outline" @click="importing = true"><Upload /> Import</Button>
            <Button as="a" :href="`/api/glossaries/${selected.id}/export`" download variant="outline" :aria-label="`Export ${selected.name}`"><Download /> Export</Button>
            <Button variant="ghost" size="icon" aria-label="Delete this list" title="Delete this list" @click="asking = true"><Trash2 /></Button>
          </div>
        </header>
        <div class="border-b bg-background/60 px-5 py-3 text-sm leading-relaxed text-muted-foreground sm:px-6">Used for new {{ languageName(selected.from_lang) }} → {{ languageName(selected.to_lang) }} translations when this list is selected.</div>
        <div v-if="terms?.length" class="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
          <div class="relative min-w-0 flex-1 sm:max-w-80"><Search class="pointer-events-none absolute top-3 left-3 size-4 text-muted-foreground" /><Input v-model="query" aria-label="Search terms" placeholder="Find a term or translation…" class="pl-9" /></div>
          <Button variant="primary" @click="edit()"><Plus /> Add term</Button>
        </div>
        <div v-if="problem" class="p-6"><Notice kind="error">{{ problem }}</Notice><Button variant="outline" class="mt-3" @click="loadTerms">Try again</Button></div>
        <div v-else-if="terms === null" class="grid gap-3 p-6" aria-label="Loading terms" aria-busy="true"><Skeleton v-for="i in 3" :key="i" class="h-12" /></div>
        <div v-else-if="!terms.length" class="px-6 py-12 text-center">
          <BookOpen class="mx-auto size-8 text-primary" /><h3 class="mt-4 text-xl font-medium">Your list is ready. Add the first term.</h3>
          <p class="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">Pair an original word or phrase with the translation you prefer. You can also bring in a CSV table.</p>
          <div class="mt-5 flex flex-wrap justify-center gap-2"><Button variant="primary" @click="edit()"><Plus /> Add first term</Button><Button variant="outline" @click="importing = true"><Upload /> Import terms</Button></div>
        </div>
        <div v-else-if="!found.length" class="px-6 py-10 text-center"><p class="text-sm font-medium">No terms match “{{ query }}”.</p><Button variant="link" class="mt-2" @click="query = ''">Clear search</Button></div>
        <template v-else>
          <div class="hidden grid-cols-[minmax(0,1fr)_minmax(0,1fr)_6rem] gap-4 border-y px-6 py-3 text-xs font-medium text-muted-foreground sm:grid"><span>Original term / {{ languageName(selected.from_lang) }}</span><span>Preferred translation / {{ languageName(selected.to_lang) }}</span><span class="sr-only">Actions</span></div>
          <ul class="divide-y" aria-label="Terms">
            <li v-for="term in found" :key="term.id" class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 px-5 py-4 hover:bg-background/60 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_6rem] sm:px-6">
              <div class="min-w-0"><span class="block text-xs text-muted-foreground sm:hidden">Original</span><button type="button" class="break-words text-left text-sm font-medium outline-none hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring" :aria-label="`Edit ${term.source}`" @click="edit(term)">{{ term.source }}</button><p v-if="term.note" class="mt-1 break-words text-xs text-muted-foreground">{{ term.note }}</p></div>
              <div class="col-start-1 min-w-0 sm:col-start-auto"><span class="block text-xs text-muted-foreground sm:hidden">Translation</span><p class="break-words text-sm">{{ term.target }}</p><p v-if="term.wrong.length" class="mt-1 break-words text-xs text-muted-foreground">Avoid: {{ term.wrong.join(', ') }}</p></div>
              <div class="col-start-2 row-start-1 flex items-start justify-end gap-1 sm:col-start-auto sm:row-start-auto"><Button variant="ghost" size="icon-sm" :aria-label="`Edit translation for ${term.source}`" @click="edit(term)"><Pencil /></Button><Button variant="ghost" size="icon-sm" :aria-label="`Remove ${term.source}`" @click="askRemove(term)"><Trash2 /></Button></div>
            </li>
          </ul>
          <p class="border-t px-6 py-3 text-xs text-muted-foreground">{{ query.trim() ? `${found.length} of ${terms.length} terms` : plural(terms.length, 'term') }}</p>
        </template>
      </Island>
    </div>

    <RememberedCorrections />

    <CreateListDialog v-if="creating" v-model:open="creating" @created="selectedId = $event" />
    <EditTermDialog v-if="editing && selected" v-model:open="editing" :list="selected" :term="edited" :terms="terms ?? []" @saved="changed" />
    <ImportWordsDialog v-if="importing && selected" v-model:open="importing" :list="selected" @imported="changed" />
    <ConfirmDialog v-model:open="asking" title="Delete this word list?" :description="`All terms in ${selected?.name ?? 'this list'} will be removed. Documents already translated stay unchanged.`" action="Delete list" @confirm="removeList" />
    <ConfirmDialog v-model:open="removingOpen" title="Remove this term?" :description="`Remove “${removing?.source ?? ''}” from this list? Existing documents stay unchanged.`" action="Remove term" @confirm="removeTerm" />
  </PageFrame>
</template>
