<script setup lang="ts">
/** Corrections the person chose to remember; used before anything is sent to a translator. */
import { Trash2 } from '@lucide/vue';
import { onMounted, shallowRef } from 'vue';
import { Button } from '@/components/ui/button';
import { Island } from '@/components/ui/island';
import { toast } from '@/components/ui/toast';
import { api, messageOf } from '@/lib/api';
import { plural } from '@/lib/format';
import { languageName } from '@/lib/languages';

interface Remembered { id: string; from_lang: string; to_lang: string; source: string; target: string }
const items = shallowRef<Remembered[]>([]);
const plain = (text: string): string => text.replace(/\[(?:\/?[fh]\d+|o\d+\/|br\/)\]/g, (marker) => (marker === '[br/]' ? ' ' : ''));

async function load(): Promise<void> {
  try { items.value = await api<Remembered[]>('/api/remembered'); } catch (error) { toast(messageOf(error), 'error'); }
}
async function remove(item: Remembered): Promise<void> {
  try { await api(`/api/remembered/${item.id}`, { method: 'DELETE' }); await load(); toast('Correction forgotten.'); } catch (error) { toast(messageOf(error), 'error'); }
}
onMounted(load);
</script>

<template>
  <Island v-if="items.length" class="mt-6 min-w-0 overflow-hidden">
    <header class="border-b p-5 sm:p-6">
      <h2 class="text-xl font-medium">Remembered corrections</h2>
      <p class="mt-1 text-sm text-muted-foreground">Used in your new documents wherever the same text appears, before anything is sent to a translator. {{ plural(items.length, 'correction') }}.</p>
    </header>
    <ul class="divide-y" aria-label="Remembered corrections">
      <li v-for="item in items" :key="item.id" class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:px-6">
        <div class="min-w-0"><span class="block text-xs text-muted-foreground">{{ languageName(item.from_lang) }}</span><p class="break-words text-sm">{{ plain(item.source) }}</p></div>
        <div class="col-start-1 min-w-0 sm:col-start-auto"><span class="block text-xs text-muted-foreground">{{ languageName(item.to_lang) }}</span><p class="break-words text-sm">{{ plain(item.target) }}</p></div>
        <div class="col-start-2 row-start-1 flex items-start sm:col-start-auto sm:row-start-auto"><Button variant="ghost" size="icon-sm" :aria-label="`Forget the correction of ${plain(item.source)}`" @click="remove(item)"><Trash2 /></Button></div>
      </li>
    </ul>
  </Island>
</template>
