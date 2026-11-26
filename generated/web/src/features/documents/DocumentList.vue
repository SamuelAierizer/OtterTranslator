<script setup lang="ts">
import { useLocalStorage } from '@vueuse/core';
import { Plus } from '@lucide/vue';
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { Button } from '@/components/ui/button';
import { Island } from '@/components/ui/island';
import { plural } from '@/lib/format';
import { session } from '@/lib/session';
import { wholeWindow } from '@/shell/window';
import DocumentList from './DocumentList.vue';
import { documents, useDocuments } from './store';

const route = useRoute();
useDocuments();
/** On a small screen either the list or what was chosen. */
const listOnly = computed(() => Boolean(route.meta.list));
const selected = computed(() => (typeof route.params.id === 'string' ? route.params.id : null));
/** Beside an open document there is no list unless someone wants it: the pages need the width. */
const wanted = useLocalStorage('otter.list', 'closed');
const beside = computed(() => !wholeWindow.value && (selected.value === null || wanted.value === 'open'));
const days = computed(() => session.info.value?.limits.retentionDays ?? 7);
</script>

<template>
  <div class="flex h-full min-h-0 gap-3">
    <Island as="aside" aria-label="Documents" class="w-full flex-col overflow-hidden lg:w-[300px] lg:shrink-0" :class="`${listOnly && !wholeWindow ? 'flex' : 'hidden'} ${beside ? 'lg:flex' : 'lg:hidden'}`">
      <header class="flex items-center justify-between gap-3 px-4 pt-4 pb-3">
        <h1 class="text-[15px] font-semibold">Documents</h1>
        <Button as-child size="sm"><RouterLink to="/documents/new"><Plus /> New</RouterLink></Button>
      </header>
      <DocumentList :jobs="documents" :selected="selected" class="min-h-0 flex-1" />
      <p class="border-t px-4 py-3 text-xs text-muted-foreground">Kept for {{ plural(days, 'day') }} after the upload. Delete a document earlier to free its space.</p>
    </Island>
    <div class="min-h-0 min-w-0 flex-1 lg:block" :class="listOnly && 'hidden'"><RouterView /></div>
  </div>
</template>
