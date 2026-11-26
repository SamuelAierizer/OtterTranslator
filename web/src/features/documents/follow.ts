import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue';
import { api, ApiError, messageOf } from '@/lib/api';
import { checksOf, isActive, type Issue, type Job, type Paragraph } from './model';

export type SideState = 'none' | 'rendering' | 'ready' | 'failed';
export interface PreviewStatus { available: boolean; source: SideState; result: SideState; /** The result is being rendered again. */ updating: boolean; version: number }
interface ParagraphNews { rev: number; total: number; translated: number; reading: boolean; paragraphs: Paragraph[] }

const INTERVAL_MS = 1200;
/** After an interruption, and while only pages are being rendered. */
const SLOW_INTERVAL_MS = 4000;
const NO_PREVIEW: PreviewStatus = { available: false, source: 'none', result: 'none', updating: false, version: 0 };

/** Everything about one document, kept up to date for as long as something can change. */
export function useDocument(id: Ref<string>, options: { preview: boolean }) {
  const job = shallowRef<Job | null>(null);
  const paragraphs = shallowRef<Paragraph[]>([]);
  const issues = shallowRef<Issue[]>([]);
  const preview = shallowRef<PreviewStatus>(NO_PREVIEW);
  const total = ref(0);
  const translated = ref(0);
  /** The text is still being looked for. */
  const reading = ref(true);
  const loading = ref(true);
  const error = ref<string | null>(null);

  let run = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Looks at once; set while a document is open. */
  let look: () => void = () => {};

  function follow(current: string, signal: AbortSignal): void {
    let rev = 0;
    /** For which state of the document the report was loaded. */
    let reported: string | null = null;
    /** For which state of the job pages were asked for. */
    let askedFor: string | null = null;
    const path = `/api/jobs/${current}`;

    const readParagraphs = async (): Promise<void> => {
      let news = await api<ParagraphNews>(`${path}/paragraphs?since=${rev}`, { signal });
      // A new attempt has a new list: changes to the old one would not fit.
      if (rev > 0 && (news.total < paragraphs.value.length || news.paragraphs.some((item) => item.state === 'waiting'))) {
        news = await api<ParagraphNews>(`${path}/paragraphs?since=0`, { signal });
        paragraphs.value = [];
      }
      if (signal.aborted) return;
      rev = news.rev;
      total.value = news.total;
      translated.value = news.translated;
      reading.value = Boolean(news.reading) || (job.value !== null && isActive(job.value));
      if (!news.paragraphs.length) return;
      const merged = new Map(paragraphs.value.map((item) => [item.position, item]));
      for (const item of news.paragraphs) merged.set(item.position, item);
      paragraphs.value = [...merged.values()].sort((a, b) => a.position - b.position);
    };

    const step = async (): Promise<number | null> => {
      const state = await api<Job>(path, { signal });
      if (signal.aborted) return null;
      job.value = state;
      loading.value = false;
      error.value = null;
      await readParagraphs();
      // Corrections and checked places change it; while they are written it is about to change again.
      const reportOf = `${rev} ${state.issues} ${state.updating}`;
      if (state.status === 'done' && reported !== reportOf) {
        const report = await api<{ issues: Issue[] }>(`${path}/report`, { signal }).catch((failure: unknown) => {
          // Finished before reports existed.
          if (failure instanceof ApiError && failure.status === 404) return { issues: [] };
          throw failure;
        });
        if (signal.aborted) return null;
        issues.value = report.issues;
        reported = reportOf;
      }
      if (options.preview) {
        const wanted = state.status === 'done' ? 'both' : 'source';
        const status = await api<PreviewStatus>(`${path}/preview`, { method: askedFor === wanted ? 'GET' : 'POST', signal });
        if (signal.aborted) return null;
        askedFor = wanted;
        preview.value = status;
      }
      if (isActive(state) || state.updating || reading.value) return INTERVAL_MS;
      return preview.value.source === 'rendering' || preview.value.result === 'rendering' || preview.value.updating ? SLOW_INTERVAL_MS / 2 : null;
    };

    let busy = false;
    let again = false;
    const loop = async (): Promise<void> => {
      let wait: number | null;
      busy = true;
      try {
        wait = await step();
      } catch (failure) {
        if (signal.aborted) return;
        const temporary = failure instanceof ApiError && (failure.status === 0 || failure.status >= 500);
        if (temporary && job.value) wait = SLOW_INTERVAL_MS;
        else {
          loading.value = false;
          error.value = messageOf(failure);
          wait = null;
        }
      }
      busy = false;
      if (signal.aborted) return;
      if (again) { again = false; wait = 0; }
      if (wait !== null) timer = setTimeout(() => void loop(), wait);
    };
    look = () => {
      if (signal.aborted) return;
      if (busy) { again = true; return; }
      clearTimeout(timer);
      void loop();
    };
    void loop();
  }

  function stop(): void {
    run.abort();
    clearTimeout(timer);
  }

  function start(): void {
    stop();
    run = new AbortController();
    job.value = null;
    paragraphs.value = [];
    issues.value = [];
    preview.value = NO_PREVIEW;
    total.value = translated.value = 0;
    reading.value = loading.value = true;
    error.value = null;
    follow(id.value, run.signal);
  }

  watch(id, start, { immediate: true });
  onScopeDispose(stop);

  return {
    job, paragraphs, issues, preview, total, translated, reading, loading, error,
    checks: computed(() => checksOf(issues.value, paragraphs.value)),
    /** Start over, for example after trying again. */
    reload: start,
    /** Something was changed: look what became of it, keeping what is shown. */
    refresh: () => look(),
  };
}
