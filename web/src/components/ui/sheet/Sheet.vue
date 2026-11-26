<script setup lang="ts">
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui';
import { X } from '@lucide/vue';

defineProps<{ title: string }>();
const open = defineModel<boolean>('open', { default: false });
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-40 bg-black/40" />
      <DialogContent class="fixed inset-y-0 right-0 z-50 flex w-[min(26rem,100vw)] flex-col gap-3 border-l bg-card p-4 shadow-xl outline-none">
        <DialogTitle class="pr-10 text-base font-semibold tracking-tight">{{ title }}</DialogTitle>
        <DialogDescription class="sr-only">{{ title }}</DialogDescription>
        <div class="min-h-0 flex-1 overflow-auto"><slot /></div>
        <DialogClose aria-label="Close" class="absolute top-3 right-3 grid size-8 place-items-center rounded-lg text-muted-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/45"><X class="size-4" /></DialogClose>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
