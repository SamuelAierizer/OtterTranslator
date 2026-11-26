<script setup lang="ts">
import { TooltipContent, TooltipPortal, TooltipRoot, TooltipTrigger } from 'reka-ui';

withDefaults(defineProps<{ text: string; side?: 'top' | 'right' | 'bottom' | 'left'; disabled?: boolean }>(), { side: 'bottom' });
</script>

<template>
  <TooltipRoot v-if="!disabled">
    <TooltipTrigger as-child><slot /></TooltipTrigger>
    <TooltipPortal>
      <TooltipContent :side="side" :side-offset="6" class="z-50 max-w-xs rounded-md bg-foreground px-2 py-1 text-xs break-words text-background shadow-md">{{ text }}</TooltipContent>
    </TooltipPortal>
  </TooltipRoot>
  <slot v-else />
</template>
