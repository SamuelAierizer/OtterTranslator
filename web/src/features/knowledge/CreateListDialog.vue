<script setup lang="ts">
import { ref } from 'vue';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { SelectField } from '@/components/ui/select';
import { api } from '@/lib/api';
import { LANGUAGES } from '@/lib/languages';
import { useSubmit } from '@/lib/useSubmit';
import { refreshGlossaries, type Glossary } from './store';

const open = defineModel<boolean>('open', { default: false });
const emit = defineEmits<{ created: [id: string] }>();
const name = ref('');
const from = ref('hu');
const to = ref('ro');
const options = LANGUAGES.map(({ code, name }) => ({ value: code, label: name }));
const { busy, error, submit } = useSubmit(async () => {
  const made = await api<Glossary>('/api/glossaries', { method: 'POST', body: { name: name.value, from: from.value, to: to.value } });
  await refreshGlossaries();
  emit('created', made.id);
  open.value = false;
});
</script>

<template>
  <Dialog v-model:open="open" title="Create a word list" description="Give related words a home, then choose the direction you translate in.">
    <form class="grid gap-5" @submit.prevent="submit">
      <div class="grid gap-1.5"><Label for="list-name">List name</Label><Input id="list-name" v-model="name" required maxlength="80" placeholder="e.g. Annual reports" autofocus /></div>
      <div class="grid grid-cols-2 gap-3">
        <div class="grid gap-1.5"><Label for="list-from">Original language</Label><SelectField id="list-from" v-model="from" label="Original language" :options="options" /></div>
        <div class="grid gap-1.5"><Label for="list-to">Translation language</Label><SelectField id="list-to" v-model="to" label="Translation language" :options="options" /></div>
      </div>
      <p class="text-sm leading-relaxed text-muted-foreground">This list will be available for documents with these languages. Existing translations stay as they are.</p>
      <p v-if="from === to" class="text-sm text-destructive" role="status">Choose two different languages.</p>
      <Notice v-if="error" kind="error">{{ error }}</Notice>
      <div class="flex justify-end gap-2"><Button variant="ghost" :disabled="busy" @click="open = false">Cancel</Button><Button type="submit" variant="primary" :disabled="busy || !name.trim() || from === to">{{ busy ? 'Creating…' : 'Create list' }}</Button></div>
    </form>
  </Dialog>
</template>
