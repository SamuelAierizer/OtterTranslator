<script setup lang="ts">
import { ArrowLeft, CircleCheck, Download, Link2, ListChecks, Maximize2, Minimize2, PanelLeftClose, PanelLeftOpen, RefreshCw, RotateCcw, Trash2, Unlink2, X, ZoomIn, ZoomOut } from '@lucide/vue';
import { onKeyStroke, useLocalStorage, useMediaQuery } from '@vueuse/core';
import { computed, defineAsyncComponent, ref, toRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Island } from '@/components/ui/island';
import { Notice } from '@/components/ui/notice';
import { Progress } from '@/components/ui/progress';
import { Segmented } from '@/components/ui/segmented';
import { Sheet } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/toast';
import { Tip } from '@/components/ui/tooltip';
import { api, messageOf } from '@/lib/api';
import { count, date, plural } from '@/lib/format';
import { languageName } from '@/lib/languages';
import { session } from '@/lib/session';
import { wholeWindow } from '@/shell/window';
import AgainDialog from './AgainDialog.vue';
import ChecksPanel from './ChecksPanel.vue';
import ParagraphEditor, { type SaveAnswer } from './edit/ParagraphEditor.vue';
import { useDocument } from './follow';
import FormatIcon from './FormatIcon.vue';
import { canRetry, checksLabel, describeStatus, isActive, whatDeletingFrees, type Check } from './model';
import { refreshDocuments } from './store';
import TextView from './TextView.vue';

const PagesView = defineAsyncComponent(() => import('./preview/PagesView.vue'));

type View = 'both' | 'result' | 'source' | 'text';
const props = defineProps<{ id: string }>();
const router = useRouter();
const canPreview = session.info.value?.preview ?? false;
const doc = useDocument(toRef(props, 'id'), { preview: canPreview });
const { job, paragraphs, checks, preview, total, translated, reading, loading, error } = doc;

const broad = useMediaQuery('(min-width: 1280px)', { ssrWidth: 1400 });
const medium = useMediaQuery('(min-width: 900px)', { ssrWidth: 1400 });
/** The list of documents beside this one. */
const list = useLocalStorage('otter.list', 'closed');
/** The places to check, when there is room for an island of their own. */
const checksBeside = useLocalStorage('otter.checks', 'open');
const openChecks = computed(() => checks.value.filter(({ checked }) => !checked));
const aside = computed(() => broad.value && !wholeWindow.value && checksBeside.value === 'open' && checks.value.length > 0);
function toggleChecks(): void {
  if (broad.value && !wholeWindow.value && checks.value.length) checksBeside.value = aside.value ? 'closed' : 'open';
  else checksOpen.value = true;
}

/** The renderer does not manage every document. The file itself is not affected. */
const isIdml = computed(() => job.value?.format === 'idml');
const undrawable = computed(() => job.value?.status === 'done' && preview.value.result === 'failed');
/** What the person chose; until then what suits the state of the document. */
const chosen = ref<View | null>(null);
const view = computed<View>({
  get: () => {
    if (isIdml.value) return 'text';
    const wanted = chosen.value ?? (canPreview && job.value?.status === 'done' && !undrawable.value ? 'both' : 'text');
    return wanted === 'both' && !medium.value ? 'result' : wanted;
  },
  set: (value) => { chosen.value = value; },
});
const views = computed(() => (canPreview && !isIdml.value ? [
  ...(medium.value ? [{ value: 'both' as const, label: 'Side by side' }] : []),
  { value: 'result' as const, label: 'Translation', disabled: job.value?.status !== 'done' },
  { value: 'source' as const, label: 'Original' },
  { value: 'text' as const, label: 'Text' },
] : []));

const zoom = ref(1);
const together = ref(true);
const selectedKey = ref<string | null>(null);
const selectedPosition = ref<number | null>(null);
const selected = computed(() => paragraphs.value.find(({ position }) => position === selectedPosition.value) ?? null);
const checksOpen = ref(false);
function deselect(): void { selectedKey.value = null; selectedPosition.value = null; }
watch(() => props.id, () => { chosen.value = null; zoom.value = 1; deselect(); });

function selectCheck(check: Check): void {
  selectedKey.value = check.key;
  selectedPosition.value = check.paragraph?.position ?? null;
  checksOpen.value = false;
}
function selectPosition(position: number): void {
  selectedPosition.value = position;
  selectedKey.value = checks.value.find((check) => check.paragraph?.position === position && !check.checked)?.key ?? null;
}
onKeyStroke('Escape', () => {
  if (checksOpen.value || asking.value || again.value) return;
  if (selectedPosition.value !== null) deselect();
  else wholeWindow.value = false;
});

// --- correcting -------------------------------------------------------------------------------------

const languages = computed(() => ({ from: job.value?.from_lang ?? '', to: job.value?.to_lang ?? '' }));
const correctable = computed(() => job.value?.status === 'done');
function onSaved({ changed }: SaveAnswer): void {
  if (changed > 1) toast(`${plural(changed, 'place')} changed.`);
  doc.refresh();
  void refreshDocuments();
}
async function onTermAdded(): Promise<void> {
  try {
    await api(`/api/jobs/${props.id}/recheck`, { method: 'POST' });
    doc.refresh();
  } catch { /* the term is stored; only this document is not looked through again */ }
}
/** From a place to check to the next one, otherwise to the next paragraph. */
function goOn(): void {
  const position = selectedPosition.value;
  if (position === null) return;
  if (selectedKey.value !== null) {
    const next = openChecks.value.find((check) => (check.paragraph?.position ?? -1) > position);
    if (next) { selectCheck(next); return; }
  }
  const next = paragraphs.value.find((paragraph) => paragraph.position > position);
  if (next) selectPosition(next.position);
}
async function takeRemedy(targets: string[], apply: boolean): Promise<void> {
  try {
    await api(`/api/jobs/${props.id}/remedies`, { method: 'POST', body: { targets, apply, revision: job.value?.revision } });
    doc.refresh();
    void refreshDocuments();
  } catch (failure) { toast(messageOf(failure), 'error'); }
}
async function markChecked(check: Check, checked: boolean): Promise<void> {
  try {
    await api(`/api/jobs/${props.id}/checks`, { method: 'POST', body: { key: check.key, checked, revision: job.value?.revision } });
    doc.refresh();
    void refreshDocuments();
  } catch (failure) { toast(messageOf(failure), 'error'); }
}

// --- the document -----------------------------------------------------------------------------------

const asking = ref(false);
const again = ref(false);
const active = computed(() => Boolean(job.value && isActive(job.value)));
async function remove(): Promise<void> {
  try {
    await api(`/api/jobs/${props.id}`, { method: 'DELETE' });
    await refreshDocuments();
    await router.push('/documents');
  } catch (failure) { toast(messageOf(failure), 'error'); }
}
async function retry(): Promise<void> {
  try {
    await api(`/api/jobs/${props.id}/retry`, { method: 'POST' });
    chosen.value = null;
    doc.reload();
    void refreshDocuments();
  } catch (failure) { toast(messageOf(failure), 'error'); }
}
const days = computed(() => session.info.value?.limits.retentionDays ?? 7);
</script>

<template>
  <Island v-if="loading || error" class="flex h-full flex-col p-5">
    <template v-if="loading"><Skeleton class="h-7 w-64" /><Skeleton class="mt-3 h-4 w-40" /><Skeleton class="mt-6 flex-1 rounded-lg" /></template>
    <div v-else class="m-auto text-center">
      <p class="text-[15px] font-medium">{{ error }}</p>
      <Button as-child variant="outline" class="mt-4"><RouterLink to="/documents">Back to documents</RouterLink></Button>
    </div>
  </Island>

  <div v-else-if="job" class="flex h-full min-h-0 gap-3">
    <Island class="flex min-w-0 flex-1 flex-col overflow-hidden">
      <header class="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
        <div class="flex min-w-0 flex-1 basis-56 items-center gap-2">
          <Button as-child variant="ghost" size="icon-sm" class="lg:hidden"><RouterLink to="/documents" aria-label="Back to documents"><ArrowLeft /></RouterLink></Button>
          <Tip v-if="!wholeWindow" :text="list === 'open' ? 'Hide the list of documents' : 'Show the list of documents'"><Button variant="ghost" size="icon-sm" class="hidden lg:inline-flex" :aria-label="list === 'open' ? 'Hide documents' : 'Show documents'" @click="list = list === 'open' ? 'closed' : 'open'"><component :is="list === 'open' ? PanelLeftClose : PanelLeftOpen" /></Button></Tip>
          <FormatIcon :format="job.format" class="size-5 text-primary" />
          <div class="min-w-0 flex-1">
            <Tip :text="job.original_name"><h2 class="truncate text-[15px] leading-tight font-semibold tracking-tight">{{ job.original_name }}</h2></Tip>
            <p class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span>{{ languageName(job.from_lang) }} → {{ languageName(job.to_lang) }}</span>
              <Badge :variant="describeStatus(job).tone">{{ describeStatus(job).text }}</Badge>
              <Badge v-if="job.corrections" variant="primary">{{ plural(job.corrections, 'correction') }}</Badge>
              <span v-if="job.updating" role="status">Updating…</span>
              <span v-if="!active" class="max-sm:hidden">Kept until {{ date(job.expires_at) }}</span>
            </p>
          </div>
        </div>
        <Segmented v-if="views.length" v-model="view" label="View" :options="views" />
        <div v-if="view !== 'text'" class="flex items-center">
          <Tip v-if="view === 'both'" :text="together ? 'Scrolling together' : 'Scrolling separately'"><Button variant="ghost" size="icon-sm" aria-label="Scroll together" :aria-pressed="together" :class="together ? 'text-primary' : ''" @click="together = !together"><component :is="together ? Link2 : Unlink2" /></Button></Tip>
          <Button variant="ghost" size="icon-sm" aria-label="Zoom out" :disabled="zoom <= 0.5" @click="zoom = Math.max(0.5, zoom - 0.25)"><ZoomOut /></Button>
          <Tip text="Fit the width"><button type="button" class="min-w-11 rounded-md px-1 py-1 text-center text-xs tabular-nums text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50" aria-label="Fit width" @click="zoom = 1">{{ Math.round(zoom * 100) }}%</button></Tip>
          <Button variant="ghost" size="icon-sm" aria-label="Zoom in" :disabled="zoom >= 3" @click="zoom = Math.min(3, zoom + 0.25)"><ZoomIn /></Button>
        </div>
        <div class="ml-auto flex shrink-0 items-center gap-1">
          <Button v-if="job.status === 'done'" variant="outline" size="sm" :aria-pressed="aside" :class="aside ? 'bg-accent' : ''" @click="toggleChecks"><component :is="openChecks.length ? ListChecks : CircleCheck" /> {{ openChecks.length ? checksLabel(openChecks.length) : checks.length ? 'All checked' : 'Nothing to check' }}</Button>
          <Tip v-if="medium" :text="wholeWindow ? 'Back (Esc)' : 'Whole window, without menu and lists'"><Button variant="ghost" size="icon-sm" :aria-label="wholeWindow ? 'Leave the whole window' : 'Whole window'" :aria-pressed="wholeWindow" @click="wholeWindow = !wholeWindow"><component :is="wholeWindow ? Minimize2 : Maximize2" /></Button></Tip>
          <Button v-if="active" variant="outline" size="sm" @click="asking = true"><X /> Cancel</Button>
          <template v-else>
            <Tip text="Translate again with your terms"><Button variant="ghost" size="icon-sm" aria-label="Translate again" @click="again = true"><RefreshCw /></Button></Tip>
            <Tip text="Finished with it? Delete it"><Button variant="ghost" size="icon-sm" aria-label="Delete" @click="asking = true"><Trash2 /></Button></Tip>
            <Button v-if="canRetry(job)" size="sm" @click="retry"><RotateCcw /> {{ job.stage === 'export_failed' ? 'Retry export' : 'Try again' }}</Button>
            <Button v-if="job.status === 'done'" as="a" :href="`/api/download/${job.id}`" download size="sm" class="ml-1"><Download /> <span class="max-sm:sr-only">{{ isIdml ? 'Download translated copy' : 'Download' }}</span></Button>
          </template>
        </div>
      </header>

      <div v-if="job.status === 'running'" class="px-4 pb-3">
        <Progress :value="job.progress" label="Translation progress" />
        <p class="mt-1.5 text-[13px] text-muted-foreground" role="status">{{ total ? `${count(translated)} of ${count(total)} paragraphs` : 'Reading the document…' }}</p>
      </div>
      <div v-else-if="canRetry(job)" class="px-4 pb-3"><Notice kind="error">{{ job.error_message || 'The translation failed.' }}</Notice></div>

      <div class="flex min-h-0 flex-1 flex-col border-t">
        <Notice v-if="isIdml" class="m-3 mb-0">IDML draft — desktop layout review required. The original stays unchanged. Download the translated copy and reopen it in desktop InDesign with the original linked assets and fonts available. Check layout, then save a new INDD or PDF locally. Translation can change wrapping and pagination. This server cannot verify overset text, missing glyphs, fonts, links, plug-ins or generated references. Composition previews are unavailable; compare and correct the text here.</Notice>
        <Notice v-if="!isIdml && !canPreview" class="m-3 mb-0">Page previews are unavailable on this server. You can compare the text here or download the document.</Notice>
        <Notice v-if="!isIdml && undrawable && view === 'text'" class="m-3 mb-0">The pages of this translation could not be drawn here. The document itself is complete; you can check it as text, or download it.</Notice>
        <TextView
          v-if="view === 'text'" :paragraphs="paragraphs" :checks="checks" :selected="selectedPosition" :reading="reading" :job-id="job.id" :languages="languages" :correctable="correctable" class="flex-1"
          @select="selectPosition" @saved="onSaved" @next="goOn" @close="deselect" @term-added="onTermAdded"
        />
        <template v-else>
          <PagesView :key="job.id" :job-id="job.id" :mode="view" :status="preview" :translated="job.status === 'done'" :updating="job.updating" :paragraphs="paragraphs" :selected="selected" :zoom="zoom" :together="together" class="flex-1" @select="selectPosition" />
          <section v-if="selected && correctable" data-editor aria-label="Correct this paragraph" class="relative max-h-[46%] shrink-0 overflow-y-auto border-t bg-card px-4 py-3 pr-12">
            <ParagraphEditor :job-id="job.id" :position="selected.position" :rev="`${selected.state}${selected.target}`" :languages="languages" with-source @saved="onSaved" @next="goOn" @close="deselect" @term-added="onTermAdded" />
            <Tip text="Close (Esc)" side="left"><Button variant="ghost" size="icon-sm" aria-label="Close" class="absolute top-2 right-2" @click="deselect"><X /></Button></Tip>
          </section>
        </template>
      </div>
    </Island>

    <Island v-if="aside" as="aside" aria-label="Places to check" class="flex w-[290px] shrink-0 flex-col">
      <ChecksPanel :checks="checks" :selected="selectedKey" class="min-h-0 flex-1 pt-2" @select="selectCheck" @check="markChecked" @remedy="takeRemedy"><h3 class="py-2 text-[15px] font-semibold">{{ checksLabel(openChecks.length) }}</h3></ChecksPanel>
    </Island>
    <Sheet v-model:open="checksOpen" title="Places to check"><ChecksPanel :checks="checks" :selected="selectedKey" @select="selectCheck" @check="markChecked" @remedy="takeRemedy" /></Sheet>

    <AgainDialog v-if="again" v-model:open="again" :job="job" />
    <ConfirmDialog
      v-model:open="asking" :title="active ? 'Stop translating?' : 'Delete this document?'"
      :description="active ? `The document is removed. What was already translated is kept for ${plural(days, 'day')}, so starting again costs only the rest.` : `The original, the translation and its preview are removed at once. ${whatDeletingFrees(job)}`"
      :action="active ? 'Stop and remove' : 'Delete document'" @confirm="remove"
    />
  </div>
</template>
