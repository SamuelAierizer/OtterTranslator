import { BookOpen } from '@lucide/vue';
import type { Feature } from '@/shell/features';

export const feature: Feature = {
  id: 'knowledge',
  nav: { label: 'Knowledge', icon: BookOpen, to: '/knowledge', order: 2 },
  routes: [{ path: '/knowledge', component: () => import('./KnowledgeView.vue') }],
};
