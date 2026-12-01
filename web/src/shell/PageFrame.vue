<script setup lang="ts">
/** A page made of islands that scrolls as a whole. */
defineProps<{ title: string; description?: string }>();
</script>

<template>
  <div class="h-full overflow-y-auto">
    <div class="mx-auto max-w-6xl px-1 pb-6 sm:px-4 lg:px-6">
      <header class="flex flex-wrap items-start justify-between gap-4 px-1 pt-5 pb-6 lg:pt-7">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight">{{ title }}</h1>
          <p v-if="description" class="mt-1 text-[15px] text-muted-foreground">{{ description }}</p>
        </div>
        <slot name="actions" />
      </header>
      <slot />
    </div>
  </div>
</template>
