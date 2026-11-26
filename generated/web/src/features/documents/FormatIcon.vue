<script setup lang="ts">
/** What kind of file a document is. */
import { FileSpreadsheet, FileText, Presentation } from '@lucide/vue';
import { computed, type Component } from 'vue';
import { session } from '@/lib/session';
import { cn } from '@/lib/utils';

const props = defineProps<{ format: string; class?: string }>();
const ICONS: Record<string, Component> = { docx: FileText, pptx: Presentation, xlsx: FileSpreadsheet };
const name = computed(() => session.info.value?.formats.find(({ id }) => id === props.format)?.name ?? 'File');
</script>

<template><component :is="ICONS[format] ?? FileText" :data-format="format" role="img" :aria-label="name" :class="cn('size-4 shrink-0', props.class)" /></template>
