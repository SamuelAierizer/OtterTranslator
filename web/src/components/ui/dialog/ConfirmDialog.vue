<script setup lang="ts">
import { Button } from '@/components/ui/button';
import Dialog from './Dialog.vue';

defineProps<{ title: string; description: string; action: string }>();
const open = defineModel<boolean>('open', { default: false });
const emit = defineEmits<{ confirm: [] }>();
const confirm = (): void => { open.value = false; emit('confirm'); };
</script>

<template>
  <Dialog v-model:open="open" :title="title" :description="description">
    <div class="flex justify-end gap-2">
      <Button variant="ghost" @click="open = false">Cancel</Button>
      <Button variant="primary" @click="confirm">{{ action }}</Button>
    </div>
  </Dialog>
</template>
