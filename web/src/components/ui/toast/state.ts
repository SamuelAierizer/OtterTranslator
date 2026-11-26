import { reactive } from 'vue';

export interface ToastItem { id: number; text: string; kind: 'info' | 'error' }
export const toasts = reactive<ToastItem[]>([]);
let next = 0;

/** Tells the person something that does not need an answer. It goes away by itself. */
export function toast(text: string, kind: ToastItem['kind'] = 'info'): void {
  const id = ++next;
  toasts.push({ id, text, kind });
  setTimeout(() => { const index = toasts.findIndex((item) => item.id === id); if (index >= 0) toasts.splice(index, 1); }, kind === 'error' ? 8000 : 4000);
}
