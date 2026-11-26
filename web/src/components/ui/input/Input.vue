<script setup lang="ts">
import { cn } from '@/lib/utils';
defineProps<{ class?: string }>();
const model = defineModel<string>();
</script>

<template><input v-model="model" :class="cn('h-10 w-full rounded-lg border bg-card px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/45 disabled:opacity-50', $props.class)" /></template>
