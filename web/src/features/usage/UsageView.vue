<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { Island } from '@/components/ui/island';
import { Notice } from '@/components/ui/notice';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { api, messageOf } from '@/lib/api';
import { count, plural } from '@/lib/format';
import { languageName } from '@/lib/languages';
import PageFrame from '@/shell/PageFrame.vue';

interface Usage {
  documents: number; characters: number; saved: number; savedShare: number;
  languages: Array<{ from: string; to: string; documents: number; characters: number }>;
  months: Array<{ month: string; documents: number; characters: number }>;
  today: { uploads: number; limit: number };
  budget: { used: number; limit: number } | null;
}
const usage = ref<Usage | null>(null);
const problem = ref<string | null>(null);
onMounted(async () => { try { usage.value = await api<Usage>('/api/usage'); } catch (error) { problem.value = messageOf(error); } });
const month = (value: string): string => new Date(`${value}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const largest = (usage: Usage): number => Math.max(1, ...usage.months.map((entry) => entry.characters));
</script>

<template>
  <PageFrame title="Usage" description="Numbers only. Nothing about your texts or file names is kept here.">
    <Notice v-if="problem" kind="error">{{ problem }}</Notice>
    <Skeleton v-else-if="!usage" class="h-40" />
    <div v-else class="grid gap-4">
      <div class="grid gap-4 sm:grid-cols-3">
        <Island class="p-5"><p class="text-sm text-muted-foreground">Documents translated</p><p class="mt-1 text-3xl font-semibold tabular-nums">{{ count(usage.documents) }}</p></Island>
        <Island class="p-5"><p class="text-sm text-muted-foreground">Characters sent</p><p class="mt-1 text-3xl font-semibold tabular-nums">{{ count(usage.characters) }}</p></Island>
        <Island class="p-5">
          <p class="text-sm text-muted-foreground">Saved</p>
          <p class="mt-1 text-3xl font-semibold tabular-nums">{{ Math.round(usage.savedShare * 100) }}%</p>
          <p class="mt-1 text-[13px] text-muted-foreground">{{ count(usage.saved) }} characters did not have to be sent again.</p>
        </Island>
      </div>

      <Island class="grid gap-3 p-5">
        <h2 class="text-sm font-semibold">Today</h2>
        <Progress :value="(usage.today.uploads / usage.today.limit) * 100" label="Uploads today" />
        <p class="text-sm text-muted-foreground">{{ usage.today.uploads }} of {{ plural(usage.today.limit, 'upload') }} in the last 24 hours. Deleting a document you uploaded today frees one.</p>
      </Island>

      <Island v-if="usage.budget" class="grid gap-3 p-5">
        <h2 class="text-sm font-semibold">Shared monthly budget</h2>
        <Progress :value="(usage.budget.used / usage.budget.limit) * 100" label="Shared monthly budget" />
        <p class="text-sm text-muted-foreground">{{ count(usage.budget.used) }} of {{ count(usage.budget.limit) }} characters used this month, by everyone using this server.</p>
      </Island>

      <div class="grid gap-4 lg:grid-cols-2">
        <Island class="grid gap-3 p-5">
          <h2 class="text-sm font-semibold">By language</h2>
          <p v-if="!usage.languages.length" class="text-sm text-muted-foreground">Nothing translated yet.</p>
          <ul v-else class="divide-y text-sm">
            <li v-for="entry in usage.languages" :key="`${entry.from}${entry.to}`" class="flex items-baseline gap-3 py-2">
              <span class="flex-1">{{ languageName(entry.from) }} → {{ languageName(entry.to) }}</span>
              <span class="text-muted-foreground tabular-nums">{{ plural(entry.documents, 'document') }} · {{ count(entry.characters) }}</span>
            </li>
          </ul>
        </Island>
        <Island class="grid gap-3 p-5">
          <h2 class="text-sm font-semibold">By month</h2>
          <p v-if="!usage.months.length" class="text-sm text-muted-foreground">Nothing translated yet.</p>
          <ul v-else class="grid gap-2 text-sm">
            <li v-for="entry in usage.months" :key="entry.month" class="grid gap-1">
              <div class="flex justify-between"><span>{{ month(entry.month) }}</span><span class="text-muted-foreground tabular-nums">{{ plural(entry.documents, 'document') }} · {{ count(entry.characters) }}</span></div>
              <Progress :value="(entry.characters / largest(usage)) * 100" :label="month(entry.month)" />
            </li>
          </ul>
        </Island>
      </div>
    </div>
  </PageFrame>
</template>
