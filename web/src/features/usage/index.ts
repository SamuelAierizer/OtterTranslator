import { ChartColumn } from '@lucide/vue';
import type { Feature } from '@/shell/features';

export const feature: Feature = {
  id: 'usage',
  nav: { label: 'Usage', icon: ChartColumn, to: '/usage', order: 3 },
  routes: [{ path: '/usage', component: () => import('./UsageView.vue') }],
};
