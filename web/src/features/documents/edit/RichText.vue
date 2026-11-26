<script setup lang="ts">
/** Text with its formatting, to read. */
import { onMounted, ref, watch } from 'vue';
import { parse, toDom, type Marks } from './rich';

const props = defineProps<{ text: string; marks: Marks }>();
const root = ref<HTMLElement | null>(null);
const draw = (): void => { root.value?.replaceChildren(toDom(parse(props.text), props.marks)); };
onMounted(draw);
watch(() => [props.text, props.marks], draw);
</script>

<template><div ref="root" class="break-words whitespace-pre-wrap" /></template>
