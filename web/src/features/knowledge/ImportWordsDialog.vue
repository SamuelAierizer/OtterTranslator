<script setup lang="ts">
import { ref } from 'vue';
import { FileSpreadsheet, Upload } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Notice } from '@/components/ui/notice';
import { toast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { plural } from '@/lib/format';
import { useSubmit } from '@/lib/useSubmit';
import type { Glossary } from './store';

const props = defineProps<{ list: Glossary }>();
const open = defineModel<boolean>('open', { default: false });
const emit = defineEmits<{ imported: [] }>();
const picker = ref<HTMLInputElement | null>(null);
const chosen = ref<File | null>(null);
const { busy, error, submit } = useSubmit(async () => {
  if (!chosen.value) return;
  if (chosen.value.size > 5 * 1024 * 1024) { error.value = 'Choose a CSV or text table smaller than 5 MB.'; return; }
  const result = await api<{ added: number; skipped: number }>(`/api/glossaries/${props.list.id}/import`, { method: 'POST', body: { table: await chosen.value.text() } });
  toast(`${plural(result.added, 'term')} imported${result.skipped ? `, ${result.skipped} skipped` : ''}.`);
  emit('imported'); open.value = false;
});
</script>

<template>
  <Dialog v-model:open="open" title="Import terms" :description="`Add a CSV or text table to ${list.name}.`">
    <form class="grid gap-5" @submit.prevent="submit">
      <div class="rounded-lg border bg-background p-4">
        <p class="text-sm font-medium">Two columns are enough</p>
        <div class="mt-3 grid grid-cols-2 gap-3 border-b pb-2 text-xs text-muted-foreground"><span>Original term</span><span>Preferred translation</span></div>
        <div class="grid grid-cols-2 gap-3 pt-2 text-sm"><span>éves jelentés</span><span>raport anual</span></div>
        <p class="mt-3 text-xs text-muted-foreground">Example only. Use commas, semicolons or tabs between columns.</p>
      </div>
      <p class="text-sm text-muted-foreground">Importing an existing term updates it. Documents already translated stay unchanged.</p>
      <input ref="picker" type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" class="sr-only" aria-label="CSV or text table" :disabled="busy" @change="chosen = ($event.target as HTMLInputElement).files?.[0] ?? null; error = null" />
      <Button variant="outline" class="h-auto min-h-11 justify-start py-3" :disabled="busy" @click="picker?.click()"><FileSpreadsheet v-if="chosen" /><Upload v-else /><span class="min-w-0 truncate">{{ chosen?.name ?? 'Choose a CSV or text file' }}</span></Button>
      <Button as="a" href="/word-list-template.csv" download variant="link" class="justify-start px-0">Download a CSV template</Button>
      <Notice v-if="error" kind="error">{{ error }}</Notice>
      <div class="flex justify-end gap-2"><Button variant="ghost" :disabled="busy" @click="open = false">Cancel</Button><Button type="submit" variant="primary" :disabled="busy || !chosen">{{ busy ? 'Importing…' : 'Import terms' }}</Button></div>
    </form>
  </Dialog>
</template>
