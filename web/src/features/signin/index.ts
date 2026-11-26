import type { Feature } from '@/shell/features';

export const feature: Feature = {
  id: 'signin',
  public: true,
  routes: [{ path: '/signin', component: () => import('./SignIn.vue'), meta: { always: false } }],
};
