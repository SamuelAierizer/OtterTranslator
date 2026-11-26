<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Notice } from '@/components/ui/notice';
import { api } from '@/lib/api';
import { session } from '@/lib/session';
import { useSubmit } from '@/lib/useSubmit';
import OtterMark from '@/shell/OtterMark.vue';

const route = useRoute();
const router = useRouter();
const info = computed(() => session.info.value);
const token = computed(() => (typeof route.query.token === 'string' ? route.query.token : null));
const expired = computed(() => route.query.expired === '1');
const mode = ref<'signin' | 'signup'>('signin');
const email = ref('');
const password = ref('');
const code = ref('');
const sent = ref(false);

/** Where the person wanted to go; only places inside the app. */
const destination = computed(() => (typeof route.query.to === 'string' && route.query.to.startsWith('/') && !route.query.to.startsWith('//') ? route.query.to : '/'));
async function enter(): Promise<void> {
  session.forget();
  await session.load();
  await router.replace(destination.value);
}

const account = useSubmit(async () => {
  await api(mode.value === 'signup' ? '/api/auth/signup' : '/api/auth/login', { method: 'POST', body: { email: email.value, password: password.value, ...(mode.value === 'signup' && code.value ? { code: code.value } : {}) } });
  await enter();
});
const link = useSubmit(async () => {
  await api('/api/auth/request', { method: 'POST', body: { email: email.value } });
  sent.value = true;
});
const confirm = useSubmit(async () => {
  await api('/api/auth/verify', { method: 'POST', body: { token: token.value } });
  await enter();
});
const canCreate = computed(() => info.value?.registration !== 'closed');
</script>

<template>
  <main class="grid min-h-dvh place-items-center bg-desk p-4">
    <div class="w-full max-w-sm rounded-2xl border bg-card p-6 shadow-island">
      <div class="mb-6 flex items-center gap-3"><OtterMark /><h1 class="text-lg font-semibold tracking-tight">OtterTranslator</h1></div>

      <template v-if="token">
        <h2 class="text-base font-semibold">Finish signing in</h2>
        <p class="mt-1 text-sm text-muted-foreground">Press the button to sign in with this link. Opening the link alone does not use it up.</p>
        <Notice v-if="confirm.error.value" kind="error" class="mt-4">{{ confirm.error.value }}</Notice>
        <Button variant="primary" class="mt-4 w-full" :disabled="confirm.busy.value" @click="confirm.submit">Continue</Button>
      </template>

      <template v-else>
        <Notice v-if="expired" class="mb-4">Your session ended. Sign in again to carry on.</Notice>
        <div v-if="canCreate" role="group" aria-label="Sign in or create an account" class="mb-5 grid grid-cols-2 gap-0.5 rounded-lg bg-muted p-0.5">
          <button v-for="entry in ([['signin', 'Sign in'], ['signup', 'Create account']] as const)" :key="entry[0]" type="button" :aria-pressed="mode === entry[0]"
            class="rounded-md py-1.5 text-sm font-medium text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/45 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm" @click="mode = entry[0]; account.error.value = null">{{ entry[1] }}</button>
        </div>

        <form class="grid gap-4" @submit.prevent="account.submit">
          <div class="grid gap-1.5"><Label for="email">Email</Label><Input id="email" v-model="email" type="email" autocomplete="email" required autofocus /></div>
          <div class="grid gap-1.5">
            <Label for="password">Password</Label>
            <Input id="password" v-model="password" type="password" :autocomplete="mode === 'signup' ? 'new-password' : 'current-password'" required :minlength="mode === 'signup' ? 8 : undefined" />
            <p v-if="mode === 'signup'" class="text-[13px] text-muted-foreground">At least 8 characters.</p>
          </div>
          <div v-if="mode === 'signup' && info?.signupCode" class="grid gap-1.5"><Label for="code">Invitation code</Label><Input id="code" v-model="code" required autocomplete="off" /></div>
          <Notice v-if="account.error.value" kind="error">{{ account.error.value }}</Notice>
          <Button type="submit" variant="primary" size="lg" :disabled="account.busy.value">{{ mode === 'signup' ? 'Create account' : 'Sign in' }}</Button>
        </form>

        <div v-if="info?.emailLinks" class="mt-5 border-t pt-4">
          <p v-if="sent" class="text-sm text-muted-foreground">If a link can be sent to {{ email }}, it is on its way. It works for 15 minutes.</p>
          <template v-else>
            <Notice v-if="link.error.value" kind="error" class="mb-3">{{ link.error.value }}</Notice>
            <Button variant="outline" class="w-full" :disabled="link.busy.value || !email.includes('@')" @click="link.submit">Email me a sign-in link instead</Button>
          </template>
        </div>
      </template>
    </div>
  </main>
</template>
