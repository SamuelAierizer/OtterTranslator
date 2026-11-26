<script setup lang="ts">
withDefaults(defineProps<{ kind?: 'info' | 'error' }>(), { kind: 'info' });
</script>

<template>
  <p :role="kind === 'error' ? 'alert' : 'status'" class="rounded-lg px-3 py-2 text-sm" :class="kind === 'error' ? 'bg-destructive/10 text-destructive' : 'bg-muted text-foreground'"><slot /></p>
</template>
