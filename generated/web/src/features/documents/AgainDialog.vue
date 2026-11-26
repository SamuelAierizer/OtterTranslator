<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Notice } from '@/components/ui/notice';
import BudgetChoice from '@/features/keys/BudgetChoice.vue';
import ListChoice from '@/features/knowledge/ListChoice.vue';
import { api, messageOf } from '@/lib/api';
import type { Job } from './model';
import { refreshDocuments } from './store';

const props = defineProps<{ job: Job }>();
const open = defineModel<boolean>('open', { required: true });
const router = useRouter();
const lists = ref<string[] | null>(null);
const budget = ref<string | null>(null);
const error = ref<string | null>(null);
const busy = ref(false);

async function start(): Promise<void> {
  busy.value = true;
  error.value = null;
  try {
    const { id } = await api<{ id: string }>(`/api/jobs/${props.job.id}/again`, { method: 'POST', body: { ...(lists.value ? { glossaries: lists.value } : {}), ...(budget.value ? { budget: budget.value } : {}) } });
    void refreshDocuments();
    open.value = false;
    await router.push(`/documents/${id}`);
  } catch (failure) { error.value = messageOf(failure); } finally { busy.value = false; }
}
</script>

<template>
  <Dialog v-model:open="open" title="Translate again" description="A new document, with what you know now. Only text that has to change is sent again; corrections you did not remember are not in it.">
    <ListChoice v-model="lists" :languages="{ from: job.from_lang, to: job.to_lang }" />
    <BudgetChoice v-model="budget" :preferred="job.budget ?? 'shared'" />
    <Notice v-if="error" kind="error">{{ error }}</Notice>
    <div class="flex justify-end gap-2"><Button variant="outline" @click="open = false">Cancel</Button><Button :disabled="busy" @click="start">Start</Button></div>
  </Dialog>
</template>
