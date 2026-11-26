<script setup lang="ts">
import { useLocalStorage } from '@vueuse/core';
import { LogOut, PanelLeftClose, PanelLeftOpen } from '@lucide/vue';
import { computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { toast } from '@/components/ui/toast';
import { Tip } from '@/components/ui/tooltip';
import { messageOf } from '@/lib/api';
import { session } from '@/lib/session';
import type { NavEntry } from './features';
import OtterMark from './OtterMark.vue';
import { wholeWindow } from './window';

defineProps<{ nav: NavEntry[] }>();
const route = useRoute();
const router = useRouter();
const { user, info } = session;
const current = (entry: NavEntry): 'page' | undefined => (route.meta.feature === entry.id ? 'page' : undefined);

/** What the person chose for the menu. Until then it is narrow where the page needs the width. */
const menu = useLocalStorage('otter.menu', '');
const narrow = computed(() => (menu.value ? menu.value === 'narrow' : Boolean(route.meta.focus)));
const toggle = (): void => { menu.value = narrow.value ? 'wide' : 'narrow'; };

// It belongs to the page that asked for it.
watch(() => route.path, () => { wholeWindow.value = false; });

async function signOut(): Promise<void> {
  try {
    await session.signOut();
    await router.push('/signin');
  } catch (error) { toast(messageOf(error), 'error'); }
}
const BUTTON = 'grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/45';
</script>

<template>
  <div class="flex h-dvh flex-col lg:flex-row">
    <aside v-if="!wholeWindow" :data-narrow="narrow" class="hidden shrink-0 flex-col py-4 transition-[width] duration-150 lg:flex" :class="narrow ? 'w-[60px] items-center px-2' : 'w-[236px] px-3'">
      <div class="mb-6 flex gap-1" :class="narrow ? 'flex-col items-center gap-3' : 'items-center'">
        <RouterLink to="/" aria-label="OtterTranslator" class="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/45" :class="!narrow && 'px-2'">
          <OtterMark />
          <span v-if="!narrow" class="truncate text-[15px] font-semibold tracking-tight">OtterTranslator</span>
        </RouterLink>
        <Tip :text="narrow ? 'Make the menu wide' : 'Make the menu narrow'" side="right"><button type="button" :aria-label="narrow ? 'Make the menu wide' : 'Make the menu narrow'" :aria-expanded="!narrow" :class="BUTTON" @click="toggle"><component :is="narrow ? PanelLeftOpen : PanelLeftClose" class="size-4" /></button></Tip>
      </div>
      <nav aria-label="Areas" class="grid gap-0.5">
        <Tip v-for="entry in nav" :key="entry.id" :text="entry.label" side="right" :disabled="!narrow">
          <RouterLink :to="entry.to" :aria-label="entry.label" :aria-current="current(entry)" class="flex h-9 items-center gap-2.5 rounded-lg text-sm font-medium text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/45 aria-[current=page]:bg-card aria-[current=page]:text-foreground aria-[current=page]:shadow-island" :class="narrow ? 'w-9 justify-center' : 'px-2.5'">
            <component :is="entry.icon" class="size-[17px] shrink-0" />
            <span v-if="!narrow">{{ entry.label }}</span>
          </RouterLink>
        </Tip>
      </nav>
      <div class="mt-auto grid gap-3" :class="narrow ? 'justify-items-center' : 'px-1'">
        <p v-if="info?.demo && !narrow" class="rounded-lg bg-check/15 px-3 py-2 text-[13px] text-check-foreground"><strong class="font-semibold">Demo.</strong> Documents are not translated.</p>
        <Tip v-else-if="info?.demo" text="Demo: documents are not translated." side="right"><span tabindex="0" class="rounded-md bg-check/15 px-1 py-0.5 text-[10px] font-semibold text-check-foreground">Demo</span></Tip>
        <div class="flex items-center gap-1">
          <p v-if="!narrow" class="min-w-0 flex-1 truncate px-1.5 text-[13px] text-muted-foreground" :title="user?.email">{{ user?.email }}</p>
          <Tip :text="narrow ? `Sign out ${user?.email ?? ''}` : 'Sign out'" side="right"><button type="button" aria-label="Sign out" :class="BUTTON" @click="signOut"><LogOut class="size-4" /></button></Tip>
        </div>
      </div>
    </aside>

    <main class="min-h-0 min-w-0 flex-1 p-3" :class="!wholeWindow && 'lg:pl-0'"><RouterView /></main>

    <nav aria-label="Areas" class="grid shrink-0 auto-cols-fr grid-flow-col border-t bg-card pb-[env(safe-area-inset-bottom)] lg:hidden">
      <RouterLink v-for="entry in nav" :key="entry.id" :to="entry.to" :aria-current="current(entry)" class="flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium text-muted-foreground outline-none focus-visible:bg-accent aria-[current=page]:text-primary">
        <component :is="entry.icon" class="size-5" />
        {{ entry.label }}
      </RouterLink>
    </nav>
  </div>
</template>
