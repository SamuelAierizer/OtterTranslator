<script setup lang="ts">
import { toasts } from './state';
</script>

<template>
  <div class="pointer-events-none fixed right-4 bottom-4 z-[60] grid gap-2" role="status" aria-live="polite">
    <p v-for="item in toasts" :key="item.id" class="pointer-events-auto max-w-sm rounded-lg px-4 py-2.5 text-sm shadow-lg" :class="item.kind === 'error' ? 'bg-destructive text-white' : 'bg-foreground text-background'">{{ item.text }}</p>
  </div>
</template>
