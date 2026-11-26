<script setup lang="ts">
import { cva } from 'class-variance-authority';
import { computed } from 'vue';

const props = withDefaults(defineProps<{ variant?: 'neutral' | 'primary' | 'check' | 'kept' | 'destructive' }>(), { variant: 'neutral' });
const classes = computed(() => cva('inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap', {
  variants: { variant: {
    neutral: 'bg-muted text-muted-foreground', primary: 'bg-primary/12 text-primary', check: 'bg-check/20 text-check-foreground',
    kept: 'bg-kept/15 text-kept', destructive: 'bg-destructive/12 text-destructive',
  } },
})({ variant: props.variant }));
</script>

<template><span :class="classes"><slot /></span></template>
