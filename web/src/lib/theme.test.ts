import { afterEach, expect, it, vi } from 'vitest';
import { effectScope, nextTick } from 'vue';

afterEach(() => { localStorage.clear(); document.documentElement.className = ''; vi.resetModules(); });
it('defaults to light even when the device prefers dark, and supports explicit choices', async () => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })) });
  const { theme, isDark, applyTheme } = await import('./theme');
  const scope = effectScope();
  scope.run(applyTheme);
  expect(theme.value).toBe('light');
  expect(isDark.value).toBe(false);
  expect(document.documentElement.style.colorScheme).toBe('light');
  theme.value = 'dark'; await nextTick();
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  theme.value = 'system'; await nextTick();
  expect(isDark.value).toBe(true);
  theme.value = 'light'; await nextTick();
  expect(document.documentElement.classList.contains('dark')).toBe(false);
  scope.stop();
});
