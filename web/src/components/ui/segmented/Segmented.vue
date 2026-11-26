<script setup lang="ts" generic="T extends string">
defineProps<{ label: string; options: Array<{ value: T; label: string; disabled?: boolean }> }>();
const model = defineModel<T>({ required: true });
</script>

<template>
  <div role="group" :aria-label="label" class="inline-flex gap-0.5 rounded-lg bg-muted p-0.5">
    <button v-for="option in options" :key="option.value" type="button" :aria-pressed="model === option.value" :disabled="option.disabled"
      class="rounded-md px-2.5 py-1 text-[13px] font-medium text-muted-foreground transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/45 disabled:opacity-50 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm"
      @click="model = option.value">{{ option.label }}</button>
  </div>
</template>
