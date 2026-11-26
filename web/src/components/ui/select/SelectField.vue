<script setup lang="ts">
defineProps<{ id?: string; label: string; options: Array<{ value: string; label: string }> }>();
const model = defineModel<string>({ required: true });
</script>

<template>
  <select :id="id" v-model="model" :aria-label="label" class="h-10 w-full rounded-lg border bg-card px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/45">
    <option v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</option>
  </select>
</template>
