<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api } from '@/lib/api';
import { session } from '@/lib/session';
import { useSubmit } from '@/lib/useSubmit';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Island } from '@/components/ui/island';
import { Notice } from '@/components/ui/notice';

const info = ref<{ personal: { provider: string } | null; companyAccess: boolean }>();
const admin = ref<{ credential: { provider: string } | null; environmentProviders: string[]; users: { id: string; email: string; allowed: number }[] }>();
const provider = ref('microsoft-translator');
const key = ref('');
const region = ref('');
const plan = ref('free');
const platformKey = ref(false);
const loaded = useSubmit(async () => {
  info.value = await api('/api/credentials');
  if (session.user.value?.admin) admin.value = await api('/api/admin/providers');
});
onMounted(() => loaded.submit());
const save = useSubmit(async () => {
  await api(platformKey.value ? '/api/admin/providers' : '/api/credentials', { method: 'PUT', body: { provider: provider.value, key: key.value, region: region.value, plan: plan.value } });
  key.value = '';
  await loaded.submit();
});
const changeError = ref('');
const changing = ref(false);
async function change(url: string, method: 'DELETE' | 'PUT', body?: unknown) {
  changing.value = true;
  changeError.value = '';
  try { await api(url, { method, body }); await loaded.submit(); }
  catch (error) { changeError.value = error instanceof Error ? error.message : 'Request failed.'; }
  finally { changing.value = false; }
}
</script>
<template>
  <Island class="grid gap-4 p-5">
    <h2 class="text-sm font-semibold">Translation keys</h2>
    <p class="text-sm">Your key: {{ info?.personal?.provider ?? 'Not configured' }}. Company usage: {{ info?.companyAccess ? 'Allowed' : 'Not enabled' }}.</p>
    <p class="text-sm text-muted-foreground">Your own key takes priority. It is encrypted on the server and never shown again. Removing it allows company usage if an administrator has granted access. Demo mode does not use keys.</p>
    <Button v-if="info?.personal" variant="outline" @click="change('/api/credentials', 'DELETE')">Remove my key</Button>
    <form class="grid gap-3" @submit.prevent="save.submit">
      <label v-if="session.user.value?.admin" class="text-sm"><input v-model="platformKey" type="checkbox"> Save as the platform default key</label>
      <label class="grid gap-1 text-sm">Provider<select v-model="provider" class="rounded border p-2"><option value="microsoft-translator">Microsoft Translator</option><option value="google-cloud">Google Cloud Translation</option></select></label>
      <label class="grid gap-1 text-sm">API key<Input v-model="key" type="password" autocomplete="off" required /></label>
      <label v-if="provider === 'microsoft-translator'" class="grid gap-1 text-sm">Resource region<Input v-model="region" required placeholder="westeurope" /></label>
      <label class="grid gap-1 text-sm">Usage plan<select v-model="plan" class="rounded border p-2"><option value="free">Stay within the free character allowance</option><option value="paid">Pay as you go (provider charges apply)</option></select></label>
      <Notice v-if="save.error.value" kind="error">{{ save.error.value }}</Notice>
      <Button type="submit" :disabled="save.busy.value">Save key</Button>
    </form>
    <Notice v-if="loaded.error.value || changeError" kind="error">{{ loaded.error.value || changeError }}</Notice>
  </Island>
  <Island v-if="admin" class="grid gap-3 p-5">
    <h2 class="text-sm font-semibold">Platform administration</h2>
    <p class="text-sm">Saved default: {{ admin.credential?.provider ?? 'None' }}. Environment defaults: {{ admin.environmentProviders.join(', ') || 'None' }}.</p>
    <Button v-if="admin.credential" variant="outline" @click="change('/api/admin/providers', 'DELETE')">Remove saved default</Button>
    <p class="text-sm text-muted-foreground">Grant company usage to trusted accounts. Administrators always have access. Revocation applies when the next queued translation starts; active translations finish.</p>
    <div v-for="person in admin.users" :key="person.id" class="flex items-center justify-between gap-3 text-sm">
      <span>{{ person.email }}</span>
      <Button variant="outline" :disabled="changing" @click="change(`/api/admin/users/${person.id}/company-access`, 'PUT', { allowed: !person.allowed })">{{ person.allowed ? 'Revoke' : 'Allow company usage' }}</Button>
    </div>
  </Island>
</template>
