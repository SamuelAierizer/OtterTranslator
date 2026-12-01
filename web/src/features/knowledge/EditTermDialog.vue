<script setup lang="ts">
import { computed, ref } from 'vue';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { api } from '@/lib/api';
import { languageName } from '@/lib/languages';
import { useSubmit } from '@/lib/useSubmit';
import type { Glossary, Term } from './store';

const props = defineProps<{ list: Glossary; term?: Term | null; terms: Term[] }>();
const open = defineModel<boolean>('open', { default: false });
const emit = defineEmits<{ saved: [] }>();
const source = ref(props.term?.source ?? '');
const target = ref(props.term?.target ?? '');
const wrong = ref(props.term?.wrong.join('\n') ?? '');
const note = ref(props.term?.note ?? '');
const existing = computed(() => props.terms.find((term) => term.source.toLocaleLowerCase() === source.value.trim().toLocaleLowerCase()));
const { busy, error, submit } = useSubmit(async () => {
  await api(`/api/glossaries/${props.list.id}/terms`, { method: 'POST', body: {
    source: source.value, target: target.value, wrong: wrong.value.split('\n').map((word) => word.trim()).filter(Boolean),
    note: note.value, checkOnly: props.term?.checkOnly ?? existing.value?.checkOnly ?? false,
  } });
  emit('saved');
  open.value = false;
});
</script>

<template>
  <Dialog v-model:open="open" :title="term ? 'Edit term' : 'Add a term'" :description="`In ${list.name}. Words and short phrases are both welcome.`">
    <form class="grid gap-5" @submit.prevent="submit">
      <div class="grid gap-1.5"><Label for="t-source">Original term <span class="font-normal text-muted-foreground">({{ languageName(list.from_lang) }})</span></Label><Input id="t-source" v-model="source" required maxlength="400" :readonly="Boolean(term)" :autofocus="!term" placeholder="Word or phrase in the document" /></div>
      <div class="grid gap-1.5"><Label for="t-target">Preferred translation <span class="font-normal text-muted-foreground">({{ languageName(list.to_lang) }})</span></Label><Input id="t-target" v-model="target" required maxlength="400" :autofocus="Boolean(term)" placeholder="How you want it translated" /></div>
      <Notice v-if="existing && !term">This term is already in the list. Saving will replace its translation and options.</Notice>
      <details :open="Boolean(term?.wrong.length || term?.note)" class="border-t pt-3">
        <summary class="cursor-pointer text-sm font-medium text-muted-foreground">More options</summary>
        <div class="mt-4 grid gap-4">
          <div class="grid gap-1.5"><Label for="t-wrong">Translations to avoid</Label><textarea id="t-wrong" v-model="wrong" rows="3" class="w-full rounded-lg border border-input bg-card px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" placeholder="One translation per line" /><p class="text-xs text-muted-foreground">These known alternatives can be replaced with your preferred translation.</p></div>
          <div class="grid gap-1.5"><Label for="t-note">Note <span class="font-normal text-muted-foreground">(optional)</span></Label><Input id="t-note" v-model="note" maxlength="200" placeholder="Context for you when reviewing this term" /></div>
        </div>
      </details>
      <Notice v-if="error" kind="error">{{ error }}</Notice>
      <div class="flex justify-end gap-2"><Button variant="ghost" :disabled="busy" @click="open = false">Cancel</Button><Button type="submit" variant="primary" :disabled="busy || !source.trim() || !target.trim()">{{ busy ? 'Saving…' : term || existing ? 'Save changes' : 'Add term' }}</Button></div>
    </form>
  </Dialog>
</template>
