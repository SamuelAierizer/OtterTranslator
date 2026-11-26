import { ref } from 'vue';
import { messageOf } from '@/lib/api';

/** Runs a form's action once at a time and keeps its error. */
export function useSubmit(action: () => Promise<void>) {
  const busy = ref(false);
  const error = ref<string | null>(null);
  async function submit(): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    error.value = null;
    try { await action(); } catch (failure) { error.value = messageOf(failure); } finally { busy.value = false; }
  }
  return { busy, error, submit };
}
