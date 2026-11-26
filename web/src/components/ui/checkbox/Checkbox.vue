<script setup lang="ts">
defineProps<{ label: string }>();
const model = defineModel<boolean>({ default: false });
</script>

<template>
  <label class="flex cursor-pointer items-center gap-2 text-sm"><input v-model="model" type="checkbox" class="size-4 accent-[var(--primary)]" /><span>{{ label }}</span></label>
</template>
