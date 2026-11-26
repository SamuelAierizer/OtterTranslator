<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { SelectField } from '@/components/ui/select';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/useSubmit';
import { glossaries, listsFor, refreshGlossaries, type Glossary } from './store';

const props = defineProps<{ languages: { from: string; to: string }; /** What was selected in the text. */ picked: string; /** The whole paragraph, for orientation. */ source: string }>();
const open = defineModel<boolean>('open', { default: false });
const emit = defineEmits<{ added: [] }>();

const word = ref(props.picked.replace(/\[[^\]]*\]/g, ''));
const translation = ref('');
const listId = ref('');
onMounted(async () => {
  if (!glossaries.value) await refreshGlossaries();
  listId.value = listsFor(props.languages.from, props.languages.to)[0]?.id ?? '';
});
const options = computed(() => [...listsFor(props.languages.from, props.languages.to).map((list) => ({ value: list.id, label: list.name })), { value: '', label: 'A new list, “My words”' }]);

const { busy, error, submit } = useSubmit(async () => {
  let id = listId.value;
  if (!id) {
    const made = await api<Glossary>('/api/glossaries', { method: 'POST', body: { name: 'My words', from: props.languages.from, to: props.languages.to } });
    id = made.id;
  }
  await api(`/api/glossaries/${id}/terms`, { method: 'POST', body: { source: word.value, target: translation.value } });
  await refreshGlossaries();
  open.value = false;
  emit('added');
});
</script>

<template>
  <Dialog v-model:open="open" title="Add a word" description="From now on, translations of this language pair use it, and documents are checked for it.">
    <form class="grid gap-4" @submit.prevent="submit">
      <p v-if="source" class="line-clamp-2 rounded-lg bg-muted px-3 py-2 text-[13px] text-muted-foreground">{{ source.replace(/\[\/?[a-z]+\d*\/?\]/g, '') }}</p>
      <div class="grid gap-1.5"><Label for="term-word">The word in the original</Label><Input id="term-word" v-model="word" required maxlength="400" /></div>
      <div class="grid gap-1.5"><Label for="term-translation">Its translation</Label><Input id="term-translation" v-model="translation" required maxlength="400" /></div>
      <div class="grid gap-1.5"><Label for="term-list">List</Label><SelectField id="term-list" v-model="listId" label="List" :options="options" /></div>
      <Notice v-if="error" kind="error">{{ error }}</Notice>
      <div class="flex justify-end gap-2"><Button variant="ghost" @click="open = false">Cancel</Button><Button type="submit" variant="primary" :disabled="busy || !word.trim() || !translation.trim()">Add</Button></div>
    </form>
  </Dialog>
</template>
