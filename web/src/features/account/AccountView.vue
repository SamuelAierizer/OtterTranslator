<script setup lang="ts">
import ProviderKeys from './ProviderKeys.vue';
import { Monitor, Moon, Sun } from '@lucide/vue';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Island } from '@/components/ui/island';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { Segmented } from '@/components/ui/segmented';
import { toast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { plural } from '@/lib/format';
import { session } from '@/lib/session';
import { theme, type Theme } from '@/lib/theme';
import { useSubmit } from '@/lib/useSubmit';
import PageFrame from '@/shell/PageFrame.vue';

const router = useRouter();
const { user, info } = session;
const joined = computed(() => (user.value ? new Date(user.value.createdAt.replace(' ', 'T') + (user.value.createdAt.includes('Z') ? '' : 'Z')).toLocaleDateString('en-GB', { dateStyle: 'long' }) : ''));

const current = ref('');
const next = ref('');
const password = useSubmit(async () => {
  await api('/api/auth/password', { method: 'POST', body: { current: current.value, password: next.value } });
  current.value = next.value = '';
  toast('Password changed.');
});

const appearance: Array<{ value: Theme; label: string }> = [{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'System' }];

const asking = ref(false);
const confirmation = ref('');
const removal = useSubmit(async () => {
  await api('/api/account', { method: 'DELETE', body: { password: confirmation.value } });
  session.forget();
  await router.replace('/signin');
});
</script>

<template>
  <PageFrame title="Account" :description="user?.email">
    <div class="grid max-w-2xl gap-4">
      <ProviderKeys />
      <Island class="grid gap-3 p-5">
        <h2 class="text-sm font-semibold">Colours</h2>
        <Segmented v-model="theme" label="Colours" :options="appearance" />
        <p class="flex items-center gap-2 text-[13px] text-muted-foreground"><Sun class="size-4" /><Moon class="size-4" /><Monitor class="size-4" /> Saved on this device.</p>
      </Island>

      <Island class="p-5">
        <form class="grid gap-4" @submit.prevent="password.submit">
          <h2 class="text-sm font-semibold">{{ user?.hasPassword ? 'Change your password' : 'Set a password' }}</h2>
          <div v-if="user?.needsCurrentPassword" class="grid gap-1.5"><Label for="current">Current password</Label><Input id="current" v-model="current" type="password" autocomplete="current-password" required /></div>
          <div class="grid gap-1.5"><Label for="next">New password</Label><Input id="next" v-model="next" type="password" autocomplete="new-password" minlength="8" required /></div>
          <Notice v-if="password.error.value" kind="error">{{ password.error.value }}</Notice>
          <div><Button type="submit" variant="primary" :disabled="password.busy.value || next.length < 8">Save password</Button></div>
        </form>
      </Island>

      <Island class="grid gap-3 p-5">
        <h2 class="text-sm font-semibold">Your documents</h2>
        <p class="text-sm text-muted-foreground">A document stays for {{ plural(info?.limits.retentionDays ?? 7, 'day') }} after you upload it, and you can remove it sooner from its page. You joined on {{ joined }}.</p>
      </Island>

      <Island class="grid gap-3 p-5">
        <h2 class="text-sm font-semibold">Delete the account</h2>
        <p class="text-sm text-muted-foreground">Removes the account, its documents, word lists and numbers of use. This cannot be undone.</p>
        <div><Button variant="outline" @click="asking = true">Delete account…</Button></div>
      </Island>
    </div>

    <Dialog v-model:open="asking" title="Delete the account?" description="The account, its documents, word lists and numbers of use are removed at once.">
      <form class="grid gap-4" @submit.prevent="removal.submit">
        <div v-if="user?.hasPassword" class="grid gap-1.5"><Label for="confirm-password">Your password</Label><Input id="confirm-password" v-model="confirmation" type="password" autocomplete="current-password" required /></div>
        <Notice v-if="removal.error.value" kind="error">{{ removal.error.value }}</Notice>
        <div class="flex justify-end gap-2"><Button variant="ghost" @click="asking = false">Cancel</Button><Button type="submit" variant="primary" :disabled="removal.busy.value">Delete account</Button></div>
      </form>
    </Dialog>
  </PageFrame>
</template>
