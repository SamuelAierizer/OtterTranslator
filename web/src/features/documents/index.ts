import { FileText } from '@lucide/vue';
import type { Feature } from '@/shell/features';

export const feature: Feature = {
  id: 'documents',
  nav: { label: 'Documents', icon: FileText, to: '/documents', order: 1 },
  routes: [{
    path: '/documents',
    component: () => import('./DocumentsLayout.vue'),
    children: [
      { path: '', component: () => import('./NewDocument.vue'), meta: { list: true } },
      { path: 'new', component: () => import('./NewDocument.vue') },
      { path: ':id', component: () => import('./Workspace.vue'), props: true, meta: { focus: true } },
    ],
  }],
};
