<script setup lang="ts">
import { ArrowLeft, ArrowLeftRight, Upload, X } from '@lucide/vue';
import { computed, onScopeDispose, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Button } from '@/components/ui/button';
import { Island } from '@/components/ui/island';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { Progress } from '@/components/ui/progress';
import { SelectField } from '@/components/ui/select';
import ListChoice from '@/features/knowledge/ListChoice.vue';
import { messageOf, uploadFile } from '@/lib/api';
import { bytes } from '@/lib/format';
import { LANGUAGES, rememberedPair, rememberPair } from '@/lib/languages';
import { session } from '@/lib/session';
import FormatIcon from './FormatIcon.vue';
import { problemWith } from './model';
import { refreshDocuments } from './store';

const router = useRouter();
const limits = computed(() => session.info.value?.limits);
const formats = computed(() => session.info.value?.formats ?? []);
const endings = computed(() => formats.value.map(({ extension }) => extension));
const file = ref<File | null>(null);
const error = ref<string | null>(null);
const over = ref(false);
/** Share of the file that was sent; null while nothing is being sent. */
const sent = ref<number | null>(null);
const pair = rememberedPair();
const from = ref(pair.from);
const to = ref(pair.to);
const lists = ref<string[] | null>(null);
const canPay = ref(true);
const options = LANGUAGES.map(({ code, name }) => ({ value: code, label: name }));
const picker = ref<HTMLInputElement | null>(null);
let cancel = new AbortController();

// Choosing the other side's language means the two should change places.
watch(from, (value, old) => { if (value === to.value) to.value = old; });
watch(to, (value, old) => { if (value === from.value) from.value = old; });
function swap(): void { [from.value, to.value] = [to.value, from.value]; }

function take(chosen: File | undefined): void {
  if (!chosen || sent.value !== null) return;
  file.value = chosen;
  error.value = problemWith(chosen, limits.value?.maxUploadBytes ?? Infinity, formats.value);
}
function onPick(event: Event): void { take((event.target as HTMLInputElement).files?.[0]); }
function onDrop(event: DragEvent): void { over.value = false; take(event.dataTransfer?.files[0]); }
function onLeave(event: DragEvent): void { if (!(event.currentTarget as Element).contains(event.relatedTarget as Node | null)) over.value = false; }

const blocked = computed(() => !file.value || !canPay.value || sent.value !== null || Boolean(problemWith(file.value, limits.value?.maxUploadBytes ?? Infinity, formats.value)));

async function translate(): Promise<void> {
  if (!file.value || blocked.value) return;
  error.value = null;
  sent.value = 0;
  cancel = new AbortController();
  const form = new FormData();
  // The languages first, so that the server knows them before the file arrives.
  form.set('from', from.value);
  form.set('to', to.value);
  if (lists.value) form.set('glossaries', lists.value.join(','));
  form.set('file', file.value);
  try {
    const { id } = await uploadFile<{ id: string }>('/api/upload', form, (share) => { sent.value = share; }, cancel.signal);
    rememberPair({ from: from.value, to: to.value });
    void refreshDocuments();
    await router.push(`/documents/${id}`);
  } catch (failure) {
    if (!(failure instanceof DOMException)) error.value = messageOf(failure);
  } finally {
    sent.value = null;
  }
}
onScopeDispose(() => cancel.abort());
</script>

<template>
  <Island class="flex h-full flex-col overflow-y-auto">
    <div class="px-4 pt-3 lg:hidden"><Button as-child variant="ghost" size="sm"><RouterLink to="/documents"><ArrowLeft /> Documents</RouterLink></Button></div>
    <div class="m-auto w-full max-w-2xl px-5 py-8 sm:px-10">
      <h2 class="text-2xl font-semibold tracking-tight">New translation</h2>
      <p class="mt-1 text-[15px] text-muted-foreground">Documents, presentations and workbooks keep their layout: tables, pictures, charts, footnotes and formulas.</p>

      <Notice v-if="error" kind="error" class="mt-5">{{ error }}</Notice>

      <div
        data-dropzone :data-over="over" class="mt-6 rounded-lg border-2 border-dashed p-8 text-center transition-colors" :class="over ? 'border-primary bg-primary/6' : 'border-input'"
        @dragenter.prevent="over = true" @dragover.prevent @dragleave="onLeave" @drop.prevent="onDrop"
      >
        <input ref="picker" type="file" :accept="endings.join()" class="hidden" aria-label="Document" @change="onPick">
        <template v-if="file">
          <div class="mx-auto flex max-w-md items-center gap-3 rounded-lg bg-muted px-4 py-3 text-left">
            <FormatIcon :format="formats.find(({ extension }) => file!.name.toLowerCase().endsWith(extension))?.id ?? ''" class="size-6 text-primary" />
            <div class="min-w-0 flex-1"><p class="truncate text-sm font-medium">{{ file.name }}</p><p class="text-[13px] text-muted-foreground">{{ bytes(file.size) }}</p></div>
            <Button v-if="sent === null" variant="ghost" size="icon-sm" aria-label="Remove file" @click="file = null; error = null"><X /></Button>
          </div>
          <Button v-if="sent === null" variant="link" class="mt-3" @click="picker?.click()">Choose another file</Button>
        </template>
        <template v-else>
          <Upload class="mx-auto size-8 text-muted-foreground" />
          <p class="mt-3 text-[15px] font-medium">Drop a document here</p>
          <p class="mt-1 text-sm text-muted-foreground">{{ formats.map(({ program, extension }) => `${program} (${extension})`).join(', ') }}, up to {{ bytes(limits?.maxUploadBytes ?? 0) }}</p>
          <Button variant="outline" class="mt-4" @click="picker?.click()">Choose a file</Button>
        </template>
          <p v-if="formats.some(format => format.experimental)" class="mt-1 text-sm text-muted-foreground">IDML translation is experimental. Export IDML from desktop InDesign, upload it, then download a translated copy. The original stays unchanged. Reopen the copy with your original linked assets and fonts, check layout, then save a new INDD or PDF locally. Translation can change wrapping and pagination. This server cannot verify overset text, missing glyphs, fonts, links, plug-ins or generated references, and cannot render InDesign previews.</p>
      </div>

      <div class="mt-6 grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div class="grid gap-1.5"><Label for="from">From</Label><SelectField id="from" v-model="from" label="From" :options="options" /></div>
        <Button variant="outline" size="icon" class="size-10 justify-self-center" aria-label="Swap languages" @click="swap"><ArrowLeftRight /></Button>
        <div class="grid gap-1.5"><Label for="to">To</Label><SelectField id="to" v-model="to" label="To" :options="options" /></div>
      </div>

      <ListChoice v-model="lists" :languages="{ from, to }" class="mt-5" />

      <div v-if="sent !== null" class="mt-6" role="status">
        <div class="mb-2 flex items-center justify-between text-sm">
          <span>{{ sent < 1 ? `Uploading ${Math.round(sent * 100)}%` : 'Checking the document…' }}</span>
          <Button variant="ghost" size="sm" @click="cancel.abort()">Cancel</Button>
        </div>
        <Progress :value="sent * 100" label="Upload progress" />
      </div>
      <Button v-else variant="primary" size="lg" class="mt-6 w-full" :disabled="blocked" @click="translate">Translate</Button>
    </div>
  </Island>
</template>
