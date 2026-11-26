<script setup lang="ts">
/** The person's documents, newest first. Each one opens its workspace. */
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { relativeTime } from '@/lib/format';
import { languageName } from '@/lib/languages';
import { session } from '@/lib/session';
import FormatIcon from './FormatIcon.vue';
import { describeStatus, shownName, type Job } from './model';

defineProps<{ jobs: Job[] | null; selected: string | null }>();
</script>

<template>
  <div class="overflow-y-auto px-2 pb-2">
    <div v-if="jobs === null" class="grid gap-1" aria-busy="true">
      <Skeleton v-for="n in 4" :key="n" class="h-14 w-full" />
    </div>
    <p v-else-if="jobs.length === 0" class="px-3 py-6 text-sm text-muted-foreground">No documents yet. Choose New to translate one.</p>
    <ul v-else class="grid gap-0.5">
      <li v-for="job in jobs" :key="job.id">
        <RouterLink :to="`/documents/${job.id}`" :aria-current="job.id === selected ? 'page' : undefined" class="flex items-center gap-3 rounded-lg px-3 py-2.5 outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/45 aria-[current=page]:bg-accent">
          <FormatIcon :format="job.format" class="text-muted-foreground" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium">{{ shownName(job.original_name, session.info.value?.formats ?? []) }}</span>
            <span class="block truncate text-xs text-muted-foreground">{{ languageName(job.from_lang) }} → {{ languageName(job.to_lang) }} · {{ relativeTime(job.created_at) }}</span>
          </span>
          <Badge :variant="describeStatus(job).tone">{{ describeStatus(job).text }}</Badge>
        </RouterLink>
      </li>
    </ul>
  </div>
</template>
