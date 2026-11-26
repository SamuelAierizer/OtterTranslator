<script setup lang="ts">
withDefaults(defineProps<{ as?: string }>(), { as: 'div' });
</script>

<template>
  <component :is="as" class="min-h-0 min-w-0 rounded-2xl border bg-card text-card-foreground shadow-island"><slot /></component>
</template>
