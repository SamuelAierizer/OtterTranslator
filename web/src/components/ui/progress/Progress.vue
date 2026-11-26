<script setup lang="ts">
defineProps<{ value: number; label: string }>();
</script>

<template>
  <div role="progressbar" :aria-label="label" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="Math.round(value)" class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
    <div class="h-full rounded-full bg-primary transition-[width] duration-300" :style="{ width: `${Math.min(100, Math.max(0, value))}%` }" />
  </div>
</template>
