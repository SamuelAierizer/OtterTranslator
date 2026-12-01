import { useMediaQuery, useStorage } from '@vueuse/core';
import { computed, watchEffect } from 'vue';

export type Theme = 'system' | 'light' | 'dark';
export const theme = useStorage<Theme>('otter.theme', 'light');
const systemIsDark = useMediaQuery('(prefers-color-scheme: dark)');
export const isDark = computed(() => theme.value === 'dark' || (theme.value === 'system' && systemIsDark.value));

/** Keeps the document in the chosen colours. */
export function applyTheme(): void {
  watchEffect(() => {
    document.documentElement.classList.toggle('dark', isDark.value);
    document.documentElement.style.colorScheme = isDark.value ? 'dark' : 'light';
  });
}
