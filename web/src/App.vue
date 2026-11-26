<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { Toaster } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import AppShell from './shell/AppShell.vue';
import type { NavEntry } from './shell/features';

defineProps<{ nav: NavEntry[] }>();
const route = useRoute();
/** Nothing is shown before it is known who is there. */
const frame = computed(() => (route.matched.length === 0 ? null : route.meta.public ? 'bare' : 'shell'));
</script>

<template>
  <TooltipProvider :delay-duration="400">
    <RouterView v-if="frame === 'bare'" />
    <AppShell v-else-if="frame === 'shell'" :nav="nav" />
    <Toaster />
  </TooltipProvider>
</template>
