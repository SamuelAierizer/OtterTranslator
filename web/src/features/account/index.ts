import { UserRound } from '@lucide/vue';
import type { Feature } from '@/shell/features';

export const feature: Feature = {
  id: 'account',
  nav: { label: 'Account', icon: UserRound, to: '/account', order: 4 },
  routes: [{ path: '/account', component: () => import('./AccountView.vue') }],
};
