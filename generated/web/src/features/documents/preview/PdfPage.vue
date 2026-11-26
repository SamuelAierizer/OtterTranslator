<script setup lang="ts">
import type { PDFPageProxy } from 'pdfjs-dist';
import { onBeforeUnmount, ref, watch } from 'vue';
import type { Rect } from './highlight';
import { drawPage } from './pdf';

const props = defineProps<{ page: PDFPageProxy; number: number; scale: number; rects: Rect[] }>();
const canvas = ref<HTMLCanvasElement | null>(null);
const drawn = ref(false);
let task: ReturnType<typeof drawPage> | undefined;
/** Only one drawing at a time may use the canvas; of several requests the last one counts. */
let turn = 0;

watch([canvas, () => props.scale], async () => {
  const mine = ++turn;
  task?.cancel();
  await task?.done;
  if (mine !== turn || !canvas.value) return;
  task = drawPage(props.page, canvas.value, props.scale);
  await task.done;
  if (mine === turn) drawn.value = true;
}, { immediate: true, flush: 'post' });
onBeforeUnmount(() => { turn++; task?.cancel(); });
</script>

<template>
  <div class="relative size-full bg-white shadow-[0_1px_3px_rgb(0_0_0/0.12)]" role="img" :aria-label="`Page ${number}`">
    <canvas ref="canvas" class="block size-full transition-opacity duration-150" :class="drawn ? 'opacity-100' : 'opacity-0'" />
    <div v-for="(rect, index) in rects" :key="index" data-highlight class="pointer-events-none absolute rounded-[2px] bg-amber-300/45 mix-blend-multiply" :style="{ left: `${(rect.x - 2) * scale}px`, top: `${(rect.y - 1) * scale}px`, width: `${(rect.width + 4) * scale}px`, height: `${(rect.height + 3) * scale}px` }" />
  </div>
</template>
