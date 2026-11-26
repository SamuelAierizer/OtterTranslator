<script setup lang="ts">
/** Text with its formatting, to type in. What Word fills in or holds stays as small blocks. */
import { onMounted, ref, watch } from 'vue';
import { applyFormat, fromDom, offsetIn, parse, pointAt, serialize, toDom, type Marks } from './rich';

const props = defineProps<{ text: string; marks: Marks; lang: string; label: string; placeholder?: string; autofocus?: boolean }>();
const emit = defineEmits<{ change: [text: string]; submit: []; leave: [] }>();
const root = ref<HTMLElement | null>(null);

const read = (): string => (root.value ? serialize(fromDom(root.value)) : props.text);
function draw(): void { root.value?.replaceChildren(toDom(parse(props.text), props.marks)); }
onMounted(() => {
  draw();
  if (props.autofocus) focus();
});
watch(() => [props.text, props.marks], () => { if (read() !== props.text) draw(); });

function select(start: number, end = start): void {
  if (!root.value) return;
  const range = document.createRange();
  const [from, to] = [pointAt(root.value, start), pointAt(root.value, end)];
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset);
  const selection = getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}
/** What is selected in here, in characters; null when the selection is elsewhere. */
function selected(): { start: number; end: number } | null {
  const selection = getSelection();
  if (!root.value || !selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!root.value.contains(range.commonAncestorContainer)) return null;
  return { start: offsetIn(root.value, range.startContainer, range.startOffset), end: offsetIn(root.value, range.endContainer, range.endOffset) };
}
function focus(): void {
  root.value?.focus();
  if (root.value) select(fromDom(root.value).filter((atom) => atom.text).length);
}

/** Puts plain text where the cursor is, so that it can be undone like typing. */
function insert(text: string): void {
  const plain = text.replace(/\s+/g, ' ');
  if (!selected()) focus();
  if (document.execCommand?.('insertText', false, plain)) return;
  const range = getSelection()?.getRangeAt(0);
  range?.deleteContents();
  range?.insertNode(document.createTextNode(plain));
  emit('change', read());
}
/** Gives the selected text a format, or none. Returns false when nothing is selected. */
function format(id: string | null): boolean {
  const place = selected();
  if (!root.value || !place || place.start === place.end) return false;
  const atoms = applyFormat(fromDom(root.value), place.start, place.end, id);
  root.value.replaceChildren(toDom(atoms, props.marks));
  select(place.start, place.end);
  emit('change', serialize(atoms));
  return true;
}
defineExpose({ focus, insert, format });

function onKey(event: KeyboardEvent): void {
  const command = event.ctrlKey || event.metaKey;
  if (event.key === 'Enter') {
    event.preventDefault();
    if (command) emit('submit');
  } else if (event.key === 'Escape') {
    event.stopPropagation();
    emit('leave');
  } else if (command && /^[biu]$/i.test(event.key)) event.preventDefault();
}
</script>

<template>
  <div
    ref="root" contenteditable="true" role="textbox" aria-multiline="true" spellcheck="true" :lang="lang" :aria-label="label" :data-placeholder="placeholder"
    class="min-h-10 rounded-lg border border-input bg-card px-3 py-2 text-[15px] leading-relaxed font-normal break-words whitespace-pre-wrap outline-none empty:before:text-muted-foreground empty:before:content-[attr(data-placeholder)] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/35"
    @input="emit('change', read())" @keydown="onKey" @paste.prevent="insert($event.clipboardData?.getData('text/plain') ?? '')" @drop.prevent
  />
</template>
